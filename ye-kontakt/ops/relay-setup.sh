#!/bin/bash
# Реле Zadarma з українського IP. Запуск на VPS (Ubuntu 22.04/24.04): bash relay-setup.sh <RELAY_KEY>
# Перед запуском: DNS A-запис relay.odrazu.com.ua → IP цього сервера (DNS only, сіра хмарка).
set -e
KEY="$1"; [ -n "$KEY" ] || { echo "usage: $0 <RELAY_KEY>"; exit 1; }
apt-get update -q && apt-get install -y -q caddy
cat > /etc/caddy/Caddyfile <<CADDY
relay.odrazu.com.ua {
	@ok {
		header X-Relay-Key $KEY
		path /v1/request/callback/ /v1/sms/send/ /v1/info/balance/ /v1/statistics/* /v1/pbx/*
	}
	handle @ok {
		request_header -X-Relay-Key
		reverse_proxy https://api.zadarma.com {
			header_up Host api.zadarma.com
		}
	}
	respond 403
}
CADDY
command -v ufw >/dev/null && ufw allow 80,443/tcp || true
systemctl enable caddy && systemctl restart caddy
sleep 3; systemctl is-active caddy && echo "OK: реле запущено"
