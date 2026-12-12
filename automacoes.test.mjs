import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const portLivre = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const {port} = s.address();
    s.close(error => error ? reject(error) : resolve(port));
  });
});

test('GET /api/automacoes devolve snapshot sintético em modo somente leitura', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pos-automacoes-'));
  const config = join(root, 'config'), vigias = join(root, 'vigias'), bin = join(root, 'bin');
  mkdirSync(config); mkdirSync(vigias); mkdirSync(bin);
  const snapshot = {
    coletadoEm: '2030-02-03T10:00:00.000Z',
    agentes: [{id: 'agent-demo-1', nome: 'Agente exemplo'}],
    rotinas: [{
      id: 'routine-demo-1', nome: 'Rotina ilustrativa', agenteId: 'agent-demo-1', agente: 'Agente exemplo',
      ativa: true, tipo: 'schedule', fuso: 'UTC', agenda: {kind: 'daily', time: '09:00'},
      proxima: '2030-02-04T09:00:00.000Z',
      ultima: {em: '2030-02-03T09:00:00.000Z', status: 'succeeded', motivo: null},
    }],
  };
  const arquivo = join(config, 'rotinas.json');
  writeFileSync(arquivo, JSON.stringify(snapshot));
  chmodSync(arquivo, 0o400);
  const fakeSystemctl = join(bin, 'systemctl');
  writeFileSync(fakeSystemctl, '#!/bin/sh\nprintf \'[]\\n\'\n');
  chmodSync(fakeSystemctl, 0o500);
  chmodSync(config, 0o500); chmodSync(vigias, 0o500); chmodSync(bin, 0o500);

  let child;
  try {
    const port = await portLivre();
    child = spawn(process.execPath, ['server.mjs'], {
      cwd: process.cwd(), stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        HOME: root, PATH: `${bin}:${process.env.PATH || '/usr/bin:/bin'}`,
        POS_HOST: '127.0.0.1', POS_PORT: String(port), POS_HOSTS: '', POS_READONLY: '1',
        POS_ROTINAS: arquivo, POS_VIGIAS: vigias, POS_STATE: join(root, 'state-inexistente.json'),
      },
    });
    let stderr = '';
    child.stderr.setEncoding('utf8'); child.stderr.on('data', chunk => { stderr += chunk; });
    const url = `http://127.0.0.1:${port}/api/automacoes?fresh=1`;
    let response;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error(`servidor encerrou antes da resposta: ${stderr}`);
      try { response = await fetch(url, {signal: AbortSignal.timeout(500)}); break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(response, 'servidor de teste iniciou no loopback');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.rotinas, {ok: true, data: snapshot});
    assert.deepEqual(body.timers, {ok: true, data: []});
    assert.deepEqual(body.vigias, {ok: true, data: []});
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await new Promise(resolve => child.once('exit', resolve));
    }
    chmodSync(config, 0o700); chmodSync(vigias, 0o700); chmodSync(bin, 0o700);
    rmSync(root, {recursive: true, force: true});
  }
});
