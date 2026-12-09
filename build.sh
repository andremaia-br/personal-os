#!/bin/sh
# Junta estilo, corpo e scripts num único index.html (sem recursos externos).
set -e
cd "$(dirname "$0")"
cat src/js/*.js > /tmp/pos-app.js
node --check /tmp/pos-app.js
if grep -qi '</script' /tmp/pos-app.js; then echo "script contém </script"; exit 1; fi
{
  printf '<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">\n<meta name="color-scheme" content="light dark">\n<meta name="theme-color" content="#eef2fa">\n<title>Personal OS</title>\n<link rel="manifest" href="/manifest.webmanifest">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="default">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Personal OS">\n'
  printf '<link rel="icon" href="data:image/svg+xml,%%3Csvg xmlns=%%27http://www.w3.org/2000/svg%%27 viewBox=%%270 0 32 32%%27%%3E%%3Crect width=%%2732%%27 height=%%2732%%27 rx=%%278%%27 fill=%%27%%234f5bd5%%27/%%3E%%3Cpath d=%%27M9 17l5 5 9-12%%27 stroke=%%27white%%27 stroke-width=%%273.2%%27 fill=%%27none%%27 stroke-linecap=%%27round%%27 stroke-linejoin=%%27round%%27/%%3E%%3C/svg%%3E">\n'
  printf '<script>try{var p=JSON.parse(localStorage.getItem("pos.prefs"));if(p&&p.theme==="dark")document.documentElement.dataset.theme="dark"}catch(e){}</script>\n'
  printf '<style>\n'; cat src/css/*.css; printf '</style>\n</head>\n<body>\n'
  cat src/body.html
  printf '<script>\n'; cat /tmp/pos-app.js; printf '</script>\n</body>\n</html>\n'
} > index.html
rm -f /tmp/pos-app.js
wc -c index.html
