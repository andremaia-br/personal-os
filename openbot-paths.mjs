import {posix, win32} from 'node:path';

// Resolve os locais padrão do OpenBot em cada sistema; os overrides mantêm
// caminhos alternativos e instalações portáteis configuráveis.
export function openbotPaths({env = process.env, platform = process.platform, home = env.HOME || env.USERPROFILE || ''} = {}) {
  const join = (platform === 'win32' ? win32 : posix).join;
  const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
  const dataDir = env.OPENBOT_DIR || (platform === 'darwin'
    ? join(home, 'Library', 'Application Support', 'OpenBot')
    : platform === 'win32'
      ? join(appData, 'OpenBot')
      : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'OpenBot'));
  const asar = env.OPENBOT_ASAR || (platform === 'darwin'
    ? '/Applications/OpenBot.app/Contents/Resources/app.asar'
    : platform === 'win32'
      ? join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'OpenBot', 'resources', 'app.asar')
      : '/opt/OpenBot/app/resources/app.asar');
  return {dataDir, asar};
}
