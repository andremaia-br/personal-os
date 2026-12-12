import test from 'node:test';
import assert from 'node:assert/strict';
import {openbotPaths} from './openbot-paths.mjs';

test('usa diretórios padrão de dados por plataforma', () => {
  assert.deepEqual(openbotPaths({platform: 'darwin', home: '/home/demo', env: {}}), {
    dataDir: '/home/demo/Library/Application Support/OpenBot',
    asar: '/Applications/OpenBot.app/Contents/Resources/app.asar',
  });
  assert.deepEqual(openbotPaths({platform: 'win32', home: 'C:\\Users\\demo', env: {}}), {
    dataDir: 'C:\\Users\\demo\\AppData\\Roaming\\OpenBot',
    asar: 'C:\\Users\\demo\\AppData\\Local\\Programs\\OpenBot\\resources\\app.asar',
  });
  assert.deepEqual(openbotPaths({platform: 'linux', home: '/home/demo', env: {}}), {
    dataDir: '/home/demo/.config/OpenBot',
    asar: '/opt/OpenBot/app/resources/app.asar',
  });
});

test('mantém os overrides genéricos OPENBOT_DIR e OPENBOT_ASAR', () => {
  assert.deepEqual(openbotPaths({platform: 'darwin', home: '/home/demo', env: {
    OPENBOT_DIR: '/tmp/openbot-fixture', OPENBOT_ASAR: '/tmp/app-fixture.asar',
  }}), {dataDir: '/tmp/openbot-fixture', asar: '/tmp/app-fixture.asar'});
});

test('respeita XDG_CONFIG_HOME e APPDATA quando configurados', () => {
  assert.deepEqual(openbotPaths({platform: 'linux', home: '/home/demo', env: {XDG_CONFIG_HOME: '/tmp/config-fixture'}}).dataDir,
    '/tmp/config-fixture/OpenBot');
  assert.deepEqual(openbotPaths({platform: 'win32', home: 'C:\\Users\\demo', env: {APPDATA: 'D:\\fixture'}}).dataDir,
    'D:\\fixture\\OpenBot');
});
