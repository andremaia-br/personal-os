import http from 'node:http';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {BlockList, isIP} from 'node:net';

const blocked = new BlockList();
for (const [ip, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(ip, prefix);
for (const [ip, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked.addSubnet(ip, prefix, 'ipv6');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function publicAddress({address, family}) {
  if (family === 4) return !blocked.check(address);
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export async function imageRequest(url, headers, signal) {
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) throw new Error('URL inválida');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  const addresses = family ? [{address: host, family}] : await lookup(host, {all: true});
  if (!addresses.length || addresses.some(entry => !publicAddress(entry))) throw new Error('endereço bloqueado');
  const transport = url.protocol === 'https:' ? https : http;
  // Mantém hostname e validação TLS, usando só os endereços da consulta acima para conectar.
  return new Promise((resolve, reject) => {
    transport.get(url, {agent: false, headers, signal, lookup(_host, options, callback) {
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    }}, resolve).once('error', reject);
  });
}
