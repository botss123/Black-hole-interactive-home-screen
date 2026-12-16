// Stand-in items for developing the scene in a browser: the user's 25 desktop
// items (from docs/reference/user-desktop.png) plus 60 sample installed apps.

/** Deterministic 12-hex-char id from a string (FNV-1a, two passes). */
function mockId(s) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ s.charCodeAt(i), 0x811c9dc5) >>> 0;
  }
  return (a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')).slice(0, 12);
}

const D = 'C:\\Users\\me\\OneDrive\\Desktop\\';

// [label, kind, launchTarget]
const desktop = [
  ['Recycle Bin', 'recycleBin', 'shell:RecycleBinFolder'],
  ['Steam', 'shortcut', D + 'Steam.lnk'],
  ['Razer Virtual Ring Light', 'shortcut', D + 'Razer Virtual Ring Light.lnk'],
  ['LuaTools', 'shortcut', D + 'LuaTools.lnk'],
  ['steamapps', 'folder', D + 'steamapps'],
  ['Zenless Zone Zero', 'url', D + 'Zenless Zone Zero.url'],
  ['Streamer Companion', 'shortcut', D + 'Streamer Companion.lnk'],
  ['ERModsManager', 'file', D + 'ERModsManager.exe'],
  ['Brave', 'shortcut', D + 'Brave.lnk'],
  ['Razer Axon', 'shortcut', D + 'Razer Axon.lnk'],
  ["Marvel's Spider-Man Remastered", 'url', D + "Marvel's Spider-Man Remastered.url"],
  ['MasteryDesk', 'shortcut', D + 'MasteryDesk.lnk'],
  ['Discord', 'shortcut', D + 'Discord.lnk'],
  ['ELDEN RING', 'url', D + 'ELDEN RING.url'],
  ['Crab Game', 'url', D + 'Crab Game.url'],
  ['steam', 'file', D + 'steam.exe'],
  ['Sekiro™ Shadows Die Twice', 'url', D + 'Sekiro™ Shadows Die Twice.url'],
  ['Fall Guys', 'url', D + 'Fall Guys.url'],
  ['Lies of P', 'url', D + 'Lies of P.url'],
  ['ELDEN VINS', 'file', D + 'ELDEN VINS.exe'],
  ['Razer Cortex', 'shortcut', D + 'Razer Cortex.lnk'],
  ['Zen', 'shortcut', D + 'Zen.lnk'],
  ['Cheat Engine', 'shortcut', D + 'Cheat Engine.lnk'],
  ['God of War', 'url', D + 'God of War.url'],
  ['ReviseLab-Study.pdf', 'file', D + 'ReviseLab-Study.pdf'],
];

const apps = [
  'Microsoft Edge', 'File Explorer', 'Settings', 'Calculator', 'Notepad', 'Paint', 'Photos',
  'Clock', 'Camera', 'Microsoft Store', 'Snipping Tool', 'Terminal', 'Task Manager',
  'Control Panel', 'Xbox', 'Spotify', 'WhatsApp', 'Microsoft Teams', 'Outlook', 'Word',
  'Excel', 'PowerPoint', 'OneNote', 'OneDrive', 'Visual Studio Code', 'OBS Studio',
  'Epic Games Launcher', 'EA app', 'Ubisoft Connect', 'Battle.net', 'Riot Client',
  'MyASUS', 'Armoury Crate', 'AMD Software', 'GlideX', 'ScreenXpert', 'Google Chrome',
  'Firefox', 'VLC media player', '7-Zip File Manager', 'Zoom', 'Steam VR', 'Medal',
  'NVIDIA Broadcast', 'Razer Synapse', 'Logitech G HUB', 'Audacity', 'GIMP', 'Blender',
  'Notion', 'Obsidian', 'Python 3.12', 'Git Bash', 'Windows Security', 'Media Player',
  'Sound Recorder', 'Sticky Notes', 'Weather', 'Maps', 'Copilot',
];

/** @type {import('../shared/contract.js').Item[]} */
export const mockItems = [
  ...desktop.map(([label, kind, launchTarget]) => ({
    id: mockId(launchTarget), label, kind,
    source: kind === 'recycleBin' ? 'system' : 'desktop',
    priority: 'main', launchTarget, iconUrl: null,
  })),
  ...apps.map((label) => {
    const launchTarget = 'shell:AppsFolder\\' + label.replace(/\W+/g, '.');
    return { id: mockId(launchTarget), label, kind: 'storeApp', source: 'startMenu', priority: 'outer', launchTarget, iconUrl: null };
  }),
];
