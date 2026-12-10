#include <libtorrent/alert.hpp>
#include <libtorrent/alert_types.hpp>
#include <libtorrent/download_priority.hpp>
#include <libtorrent/units.hpp>
#include <libtorrent/magnet_uri.hpp>
#include <libtorrent/session.hpp>
#include <libtorrent/settings_pack.hpp>
#include <libtorrent/torrent_handle.hpp>
#include <libtorrent/torrent_status.hpp>
#include <libtorrent/torrent_flags.hpp>
#include <nlohmann/json.hpp>

#include <atomic>
#include <chrono>
#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <stdexcept>
#include <functional>
#include <filesystem>
#include <cstdlib>
#include <limits>

namespace lt = libtorrent;
using json = nlohmann::json;

struct Task {
    std::string id;
    std::string download_path;
    lt::torrent_handle handle;
    std::vector<int> selected_files;
    std::string media_type;
    int season = -1;
    int episode = -1;
    bool selection_applied = false;
    bool needs_rescan = false;
    bool recheck_started = false;
    bool recheck_observed = false;
    bool recheck_complete = true;
};

std::mutex tasks_mutex;
std::mutex output_mutex;
std::map<std::string, Task> tasks;
std::atomic<bool> running{true};

void emit(const json& value) {
    std::lock_guard<std::mutex> lock(output_mutex);
    std::cout << value.dump() << std::endl;
}

json status_json(const lt::torrent_status& status) {
    return {
        {"status", static_cast<int>(status.state)},
        {"progress", status.progress},
        {"totalBytes", status.total_wanted},
        {"downloadedBytes", status.total_wanted_done},
        {"downloadSpeed", status.download_rate},
        {"uploadSpeed", status.upload_rate},
        {"peers", status.num_peers},
        {"seeds", status.num_seeds}
    };
}

void monitor(lt::session& session) {
    while (running.load()) {
        std::vector<lt::alert*> alerts;
        session.pop_alerts(&alerts);
        for (auto* alert : alerts) {
            // Surface concrete tracker, metadata and peer alerts. libtorrent's
            // alert_cast requires a concrete alert type (torrent_alert is abstract).
            lt::torrent_alert* torrent_event = nullptr;
            if (auto* event = lt::alert_cast<lt::tracker_error_alert>(alert)) torrent_event = event;
            else if (auto* event = lt::alert_cast<lt::tracker_reply_alert>(alert)) torrent_event = event;
            else if (auto* event = lt::alert_cast<lt::tracker_announce_alert>(alert)) torrent_event = event;
            else if (auto* event = lt::alert_cast<lt::peer_connect_alert>(alert)) torrent_event = event;
            else if (auto* event = lt::alert_cast<lt::peer_disconnected_alert>(alert)) torrent_event = event;
            else if (auto* event = lt::alert_cast<lt::metadata_received_alert>(alert)) torrent_event = event;
            if (torrent_event != nullptr) {
                std::string event_task_id;
                {
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    for (const auto& [id, task] : tasks) {
                        if (task.handle == torrent_event->handle) { event_task_id = id; break; }
                    }
                }
                if (!event_task_id.empty()) {
                    emit({{"event","diagnostic"},{"taskId",event_task_id},{"message",alert->message()}});
                }
            }
            if (auto* error = lt::alert_cast<lt::torrent_error_alert>(alert)) {
                std::string task_id;
                {
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    for (const auto& [id, task] : tasks) {
                        if (task.handle == error->handle) { task_id = id; break; }
                    }
                }
                if (!task_id.empty()) emit({{"event","state"},{"taskId",task_id},{"state","engine-error"},{"error",error->error.message()}});
            } else if (auto* checked = lt::alert_cast<lt::torrent_checked_alert>(alert)) {
                std::lock_guard<std::mutex> lock(tasks_mutex);
                for (auto& [id, task] : tasks) {
                    if (task.handle == checked->handle && task.needs_rescan && task.recheck_started) {
                        task.recheck_observed = true;
                        task.recheck_complete = true;
                        break;
                    }
                }
            }
        }
        std::vector<std::pair<std::string, lt::torrent_handle>> snapshot;
        {
            std::lock_guard<std::mutex> lock(tasks_mutex);
            for (const auto& [id, task] : tasks) snapshot.emplace_back(id, task.handle);
        }
        for (const auto& [id, handle] : snapshot) {
            try {
            if (!handle.is_valid()) continue;
            const auto status = handle.status();
            if (status.has_metadata) {
                bool apply_selection = false;
                std::vector<int> selected;
                {
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    auto found = tasks.find(id);
                    if (found != tasks.end() && !found->second.selection_applied) {
                        selected = found->second.selected_files;
                        apply_selection = true;
                    }
                }
                if (apply_selection) {
                    auto info = handle.torrent_file();
                    if (info) {
                        const auto& storage = info->layout();
                        std::vector<int> video_indexes;
                        std::vector<int> exact_episode_indexes;
                        std::vector<int> explicit_indexes;
                        explicit_indexes.reserve(selected.size());
                        for (const int index : selected) {
                            if (index >= 0 && index < storage.num_files() &&
                                !storage.pad_file_at(lt::file_index_t{index})) {
                                explicit_indexes.push_back(index);
                            }
                        }
                        std::string season_episode;
                        std::string alternate_episode;
                        std::string episode_label;
                        std::string short_episode;
                        {
                            std::lock_guard<std::mutex> lock(tasks_mutex);
                            auto found = tasks.find(id);
                            if (found != tasks.end() && found->second.media_type == "tv" &&
                                found->second.season >= 0 && found->second.episode >= 0) {
                                auto two_digits = [](int value) { return value < 10 ? "0" + std::to_string(value) : std::to_string(value); };
                                season_episode = "s" + two_digits(found->second.season) + "e" + two_digits(found->second.episode);
                                alternate_episode = std::to_string(found->second.season) + "x" + two_digits(found->second.episode);
                                episode_label = "episode " + two_digits(found->second.episode);
                                short_episode = "ep" + two_digits(found->second.episode);
                            }
                        }
                        for (int index = 0; index < storage.num_files(); ++index) {
                            auto filename = storage.file_path(lt::file_index_t{index});
                            auto dot = filename.find_last_of('.');
                            auto extension = dot == std::string::npos ? std::string{} : filename.substr(dot);
                            std::transform(extension.begin(), extension.end(), extension.begin(), [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
                            std::string lower_name = filename;
                            std::transform(lower_name.begin(), lower_name.end(), lower_name.begin(), [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
                            const bool video = extension == ".mp4" || extension == ".m4v" || extension == ".mkv" || extension == ".avi" ||
                                extension == ".mov" || extension == ".webm" || extension == ".ogv" || extension == ".mpg" ||
                                extension == ".mpeg" || extension == ".wmv" || extension == ".flv" || extension == ".ts" || extension == ".m2ts";
                            const bool extra = lower_name.find("sample") != std::string::npos ||
                                lower_name.find("trailer") != std::string::npos ||
                                lower_name.find("preview") != std::string::npos ||
                                lower_name.find("featurette") != std::string::npos ||
                                lower_name.find("bonus") != std::string::npos;
                            if (video && !extra) {
                                video_indexes.push_back(index);
                                if (!season_episode.empty() &&
                                    (lower_name.find(season_episode) != std::string::npos ||
                                     lower_name.find(alternate_episode) != std::string::npos ||
                                     lower_name.find(episode_label) != std::string::npos ||
                                     lower_name.find(short_episode) != std::string::npos)) exact_episode_indexes.push_back(index);
                            }
                        }
                        const auto& payload_indexes = !explicit_indexes.empty() ? explicit_indexes :
                            (!exact_episode_indexes.empty() ? exact_episode_indexes : video_indexes);
                        for (int index = 0; index < storage.num_files(); ++index) {
                            const bool keep = std::find(payload_indexes.begin(), payload_indexes.end(), index) != payload_indexes.end();
                            handle.file_priority(lt::file_index_t{index}, keep ? lt::default_priority : lt::dont_download);
                        }
                        std::string download_root;
                        {
                            std::lock_guard<std::mutex> lock(tasks_mutex);
                            const auto found = tasks.find(id);
                            if (found != tasks.end()) download_root = found->second.download_path;
                        }
                        bool has_partial_data = false;
                        if (!download_root.empty()) {
                            const auto root_path = std::filesystem::u8path(download_root.begin(), download_root.end());
                            for (int index = 0; index < storage.num_files(); ++index) {
                                std::error_code file_error;
                                const std::string relative_path = storage.file_path(lt::file_index_t{index});
                                const auto file_path = root_path /
                                    std::filesystem::u8path(relative_path.begin(), relative_path.end());
                                if (std::filesystem::exists(file_path, file_error) &&
                                    std::filesystem::file_size(file_path, file_error) > 0) {
                                    has_partial_data = true;
                                    break;
                                }
                            }
                        }
                        // Recheck existing pieces before resuming data written by a
                        // different engine. Never trust another engine's resume map.
                        {
                            std::lock_guard<std::mutex> lock(tasks_mutex);
                            auto found = tasks.find(id);
                            if (found != tasks.end()) {
                                found->second.recheck_started = has_partial_data;
                                found->second.recheck_complete = !has_partial_data;
                            }
                        }
                        {
                            std::lock_guard<std::mutex> lock(tasks_mutex);
                            auto found = tasks.find(id);
                            if (found != tasks.end()) found->second.selection_applied = true;
                        }
                        if (has_partial_data) handle.force_recheck();
                        // The magnet's first announce is needed to discover peers and
                        // fetch metadata. At that point every file is intentionally
                        // deselected, so peers can reject the connection as upload-only.
                        // Re-announce after applying the real file priorities (and
                        // starting any disk recheck) so the swarm gets a fresh chance
                        // to establish a useful download connection.
                        handle.force_reannounce();
                    }
                }
            }
            const auto current_status = handle.status();
            bool needs_rescan = false;
            bool recheck_complete = true;
            bool selection_applied = false;
            {
                std::lock_guard<std::mutex> lock(tasks_mutex);
                auto found = tasks.find(id);
                if (found != tasks.end()) {
                    needs_rescan = found->second.needs_rescan;
                    selection_applied = found->second.selection_applied;
                    if (found->second.recheck_started) {
                        const bool checking = current_status.state == lt::torrent_status::checking_files ||
                            current_status.state == lt::torrent_status::checking_resume_data;
                        if (checking) found->second.recheck_observed = true;
                        else if (found->second.recheck_observed) found->second.recheck_complete = true;
                    }
                    recheck_complete = found->second.recheck_complete;
                }
            }
            emit({{"event","progress"},{"taskId",id},{"data",status_json(current_status)}});
            const bool verifying = current_status.state == lt::torrent_status::checking_files ||
                current_status.state == lt::torrent_status::checking_resume_data ||
                (needs_rescan && !recheck_complete) || !current_status.has_metadata || !selection_applied;
            const bool complete = current_status.has_metadata && selection_applied &&
                current_status.is_finished && (!needs_rescan || recheck_complete);
            const auto torrent_flags = handle.flags();
            const bool paused = (torrent_flags & lt::torrent_flags::paused) != lt::torrent_flags_t{};
            const char* state = complete ? "complete" :
                paused ? "paused" : verifying ? "verifying" : "downloading";
            emit({{"event","state"},{"taskId",id},{"state",state}});
            } catch (const std::exception& error) {
                emit({{"event","state"},{"taskId",id},{"state","engine-error"},{"error",error.what()}});
            } catch (...) {
                emit({{"event","state"},{"taskId",id},{"state","engine-error"},{"error","Unknown libtorrent worker error"}});
            }
        }
        std::this_thread::sleep_for(std::chrono::seconds(2));
    }
}

int main() {
    lt::settings_pack settings;
    const char* configured_interfaces = std::getenv("VIVID_LIBTORRENT_LISTEN_INTERFACES");
    settings.set_str(lt::settings_pack::listen_interfaces,
        configured_interfaces != nullptr && configured_interfaces[0] != '\0' ? configured_interfaces : "0.0.0.0:0");
    settings.set_bool(lt::settings_pack::enable_dht, true);
    settings.set_bool(lt::settings_pack::enable_lsd, true);
    // Magnets can carry multiple trackers (including a local tracker during
    // recovery tests). Announce across every tracker tier instead of relying
    // on a single tracker being reachable.
    settings.set_bool(lt::settings_pack::announce_to_all_trackers, true);
    settings.set_bool(lt::settings_pack::announce_to_all_tiers, true);
    settings.set_bool(lt::settings_pack::enable_upnp, false);
    settings.set_bool(lt::settings_pack::enable_natpmp, false);
    // Tracker and peer lifecycle alerts are required to diagnose discovery and
    // reconnect failures. libtorrent defaults to error alerts only.
    settings.set_int(lt::settings_pack::alert_mask,
        lt::alert_category::error | lt::alert_category::tracker |
        lt::alert_category::connect | lt::alert_category::peer |
        lt::alert_category::status);
    lt::session session(settings);

    std::thread monitor_thread(monitor, std::ref(session));
    std::string line;
    while (std::getline(std::cin, line)) {
        json request;
        try { request = json::parse(line); }
        catch (...) { emit({{"id",nullptr},{"ok",false},{"error","Invalid JSON request"}}); continue; }

        const auto id = request.value("id", std::string{});
        const auto method = request.value("method", std::string{});
        const auto params = request.value("params", json::object());
        try {
            json result = json::object();
            const auto task_id = params.value("taskId", std::string{});
            if (method == "start") {
                if (task_id.empty()) throw std::runtime_error("A non-empty task ID is required");
                {
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    if (tasks.find(task_id) != tasks.end()) throw std::runtime_error("Task ID is already active");
                }
                const auto magnet = params.value("magnet", std::string{});
                const auto download_path = params.value("downloadPath", std::string{"."});
                const auto media = params.value("media", json::object());
                if (!media.is_object()) throw std::runtime_error("Task media must be an object");
                const auto media_type = media.value("media_type", std::string{});
                const int season = media.contains("season") && media["season"].is_number_integer() ? media["season"].get<int>() : -1;
                const int episode = media.contains("episode") && media["episode"].is_number_integer() ? media["episode"].get<int>() : -1;
                const bool needs_rescan = params.value("needsRescan", false);
                std::vector<int> selected_files;
                if (params.contains("selectedFiles") && params["selectedFiles"].is_array()) {
                    for (const auto& index : params["selectedFiles"]) {
                        if (index.is_number_integer()) {
                            const auto value = index.get<std::int64_t>();
                            if (value >= 0 && value <= (std::numeric_limits<int>::max)()) {
                                selected_files.push_back(static_cast<int>(value));
                            }
                        }
                    }
                }
                lt::error_code ec;
                auto add = lt::parse_magnet_uri(magnet, ec);
                if (ec) throw std::runtime_error(ec.message());
                add.save_path = download_path;
                // Keep every file deselected until torrent metadata has been
                // inspected and the movie/episode payload has been chosen.
                add.flags |= lt::torrent_flags::default_dont_download;
                auto handle = session.add_torrent(std::move(add), ec);
                if (ec) throw std::runtime_error(ec.message());
                {
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    tasks.emplace(task_id, Task{task_id, download_path, handle, selected_files, media_type, season, episode, false, needs_rescan, false, false, !needs_rescan});
                }
                // Register the handle before announcing: the monitor thread
                // must be able to associate immediate tracker/peer alerts with
                // this task instead of dropping them during startup.
                handle.force_reannounce();
                result = {{"taskId",task_id}};
            } else if (method == "pause" || method == "resume" || method == "cancel" || method == "status") {
                lt::torrent_handle handle;
                {
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    auto found = tasks.find(task_id);
                    if (found == tasks.end()) throw std::runtime_error("Unknown task ID");
                    handle = found->second.handle;
                }
                if (method == "pause") handle.pause();
                else if (method == "resume") handle.resume();
                else if (method == "cancel") {
                    session.remove_torrent(handle);
                    std::lock_guard<std::mutex> lock(tasks_mutex);
                    tasks.erase(task_id);
                } else result = status_json(handle.status());
            } else if (method == "shutdown") {
                running.store(false);
                result = {{"stopping",true}};
            } else {
                throw std::runtime_error("Unsupported worker method");
            }
            emit({{"id",id},{"ok",true},{"result",result}});
            if (method == "shutdown") break;
        } catch (const std::exception& error) {
            emit({{"id",id},{"ok",false},{"error",error.what()}});
        }
    }

    running.store(false);
    if (monitor_thread.joinable()) monitor_thread.join();
    return 0;
}
