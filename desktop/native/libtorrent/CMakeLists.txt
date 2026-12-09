cmake_minimum_required(VERSION 3.24)
project(vivid_libtorrent_worker LANGUAGES CXX)

find_package(LibtorrentRasterbar CONFIG REQUIRED)
find_package(nlohmann_json CONFIG REQUIRED)

add_executable(vivid-libtorrent-worker worker.cpp)
target_compile_features(vivid-libtorrent-worker PRIVATE cxx_std_17)
target_link_libraries(vivid-libtorrent-worker PRIVATE LibtorrentRasterbar::torrent-rasterbar nlohmann_json::nlohmann_json)
set_target_properties(vivid-libtorrent-worker PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)
