#!/bin/bash
# Міст «Одразу»: воркер → Caddy (/ari/channels, X-Relay-Key) → Asterisk ARI → дзвінок клієнту з Києва (внутрішній 101)
# → після відповіді Dial внутрішній 100 → переадресація Zadarma → OpenAI (Андрій).
# Передумова: pjsip.conf з ендпоінтом "zadarma" (внутрішній 101 Registered), Caddy з реле.
set -e
KEY=$(grep -oP 'X-Relay-Key \K[0-9a-f]+' /etc/caddy/Caddyfile | head -1)
[ -n "$KEY" ] || { echo "no relay key in Caddyfile"; exit 1; }
ARIPASS=$(openssl rand -hex 16)
B64=$(printf 'odrazu:%s' "$ARIPASS" | base64 -w0)
printf '[general]\nenabled=yes\nbindaddr=127.0.0.1\nbindport=8088\n' > /etc/asterisk/http.conf
printf '[general]\nenabled=yes\n\n[odrazu]\ntype=user\nread_only=no\npassword=%s\npassword_format=plain\n' "$ARIPASS" > /etc/asterisk/ari.conf
chmod 640 /etc/asterisk/ari.conf
printf '[outbound]\nexten => s,1,NoOp(odrazu ${YK_REF})\n same => n,Dial(PJSIP/100@zadarma,30)\n same => n,Hangup()\n\n[from-zadarma]\nexten => _X.,1,Hangup()\nexten => s,1,Hangup()\n' > /etc/asterisk/extensions.conf
cat > /etc/caddy/Caddyfile <<CADDY
relay.odrazu.com.ua {
  @call {
    header X-Relay-Key $KEY
    path /ari/channels
    method POST
  }
  handle @call {
    request_header -X-Relay-Key
    reverse_proxy 127.0.0.1:8088 {
      header_up Authorization "Basic $B64"
    }
  }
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
systemctl restart asterisk && systemctl reload caddy && sleep 8
asterisk -rx "pjsip show registrations" | grep -i zadarma
asterisk -rx "ari show users"
curl -s -o /dev/null -w "ari via caddy, no key: %{http_code} (ждём 403)\n" -X POST https://relay.odrazu.com.ua/ari/channels
echo "OK: міст готовий"
