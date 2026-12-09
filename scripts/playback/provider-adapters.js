/**
 * Shared provider capability registry for Watch Room playback.
 *
 * URL construction intentionally remains in each existing player module.
 * A provider is not remotely controllable merely because it emits progress
 * messages. Capabilities are opt-in and default to false.
 */

const NO_CAPABILITIES = Object.freeze({
  canPlay: false,
  canPause: false,
  canSeek: false,
  canReadPosition: false,
  canReadStatus: false,
  canReportEnded: false
});

function provider(playerId, providerId, label, origin, capabilities = NO_CAPABILITIES) {
  return Object.freeze({
    playerId,
    providerId,
    label,
    origin,
    capabilities: Object.freeze({ ...NO_CAPABILITIES, ...capabilities })
  });
}

const VID_SRC_CAPABILITIES = Object.freeze({
  canPlay: true,
  canPause: true,
  canSeek: true,
  canReadPosition: true,
  canReadStatus: true,
  canReportEnded: true
});

const CINESRC_CAPABILITIES = Object.freeze({
  canPlay: true,
  canPause: true,
  canSeek: true,
  canReadPosition: true,
  canReadStatus: true,
  canReportEnded: true
});

// Player 1 provider IDs match scripts/watch.js source IDs.
const BINGEAPI_CAPABILITIES = Object.freeze({
  canPlay: true,
  canPause: true,
  canSeek: true,
  canReadPosition: true,
  canReadStatus: true,
  canReportEnded: true
});

// Player 1 serves regular movies/TV through BingeAPI with EmbedWave as the
// sole retained alternate. Anime's dedicated preview/premium players are separate.
const PLAYER_1 = [
  provider("player1", "bingeapi", "BingeAPI", "https://bingeapi.st", BINGEAPI_CAPABILITIES),
  provider("player1", "embedwave", "EmbedWave", "https://embedwave.cc")
];

// Player 2 IDs match buildTflixSecondaryServerUrl() in
// scripts/playback/tflix-secondary-player.js. CineSRC is enabled because its
// documented command and event protocol is implemented below.
const PLAYER_2 = [
  provider("player2", "moviesapi", "MoviesAPI", "https://moviesapi.to"),
  provider("player2", "vidsrc-embed", "VidSrc Embed", "https://vidsrc-embed.ru"),
  provider("player2", "cinesrc", "CineSRC", "https://cinesrc.st", CINESRC_CAPABILITIES),
  provider("player2", "vidfast", "VidFast", "https://vidfast.vc"),
  provider("player2", "vidlink", "VidLink", "https://vidlink.pro")
];

const ADAPTERS = new Map([...PLAYER_1, ...PLAYER_2].map(item => [
  item.playerId + ":" + item.providerId,
  item
]));

export function getProviderAdapter(playerId, providerId) {
  if (typeof playerId !== "string" || typeof providerId !== "string") return null;
  return ADAPTERS.get(playerId + ":" + providerId) || null;
}

export function listProviderAdapters(playerId) {
  return [...ADAPTERS.values()]
    .filter(item => !playerId || item.playerId === playerId)
    .map(item => ({ ...item, capabilities: { ...item.capabilities } }));
}

export function providerSupports(playerId, providerId, capability) {
  const adapter = getProviderAdapter(playerId, providerId);
  return Boolean(adapter && Object.hasOwn(adapter.capabilities, capability) && adapter.capabilities[capability] === true);
}

export function sendProviderCommand({ adapter, frame, action, position } = {}) {
  if (!adapter || !frame?.contentWindow || !frame.src) return false;
  const commandCapability = action === "play" ? "canPlay"
    : action === "pause" ? "canPause"
    : action === "seek" ? "canSeek"
    : null;
  if (!commandCapability || !adapter.capabilities[commandCapability]) return false;

  let frameOrigin;
  try { frameOrigin = new URL(frame.src).origin; } catch { return false; }
  if (frameOrigin !== adapter.origin) return false;

  let message;
  if (adapter.playerId === "player1" && adapter.providerId === "bingeapi") {
    message = action === "seek"
      ? { source: "bingeapi_player_command", command: "seek", value: Math.max(0, Number(position) || 0) }
      : { source: "bingeapi_player_command", command: action };
  } else if (adapter.playerId === "player2" && adapter.providerId === "cinesrc") {
    const command = action === "seek" ? "seek" : action;
    const args = action === "seek" ? [Math.max(0, Number(position) || 0)] : [];
    message = { type: "cinesrc:command", command, args };
  } else {
    message = action === "seek"
      ? { player: true, action: "seek" + Math.max(0, Math.floor(Number(position) || 0)) }
      : { player: true, action };
  }
  frame.contentWindow.postMessage(message, adapter.origin);
  return true;
}
