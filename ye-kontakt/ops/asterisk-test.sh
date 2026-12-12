#!/bin/bash
# Тест: чи пропускає Zadarma дзвінок на мобільний UA, якщо він починається з пристрою в Україні.
# Asterisk на VPS реєструється як внутрішній 101 і сам дзвонить. Пароль 101 — у змінній P.
[ -n "$P" ] || { echo "спершу: read -s -p 'Пароль 101: ' P; echo"; exit 1; }
apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q asterisk
cat > /etc/asterisk/pjsip.conf <<CFG
[transport-udp]
type=transport
protocol=udp
bind=0.0.0.0:5060
external_media_address=185.65.245.228
external_signaling_address=185.65.245.228

[zadarma]
type=registration
outbound_auth=zadarma-auth
server_uri=sip:pbx.zadarma.com
client_uri=sip:612007-101@pbx.zadarma.com
retry_interval=60

[zadarma-auth]
type=auth
auth_type=userpass
username=612007-101
password=$P

[zadarma]
type=aor
contact=sip:pbx.zadarma.com

[zadarma]
type=endpoint
context=from-zadarma
disallow=all
allow=alaw,ulaw
outbound_auth=zadarma-auth
aors=zadarma
from_user=612007-101
from_domain=pbx.zadarma.com
direct_media=no
rtp_symmetric=yes
force_rport=yes
CFG
chmod 640 /etc/asterisk/pjsip.conf
(command -v ufw >/dev/null && ufw allow 5060/udp && ufw allow 10000:20000/udp; true)
systemctl restart asterisk && sleep 10
asterisk -rx "pjsip show registrations"
asterisk -rx "channel originate PJSIP/380966317474@zadarma application Playback demo-congrats"
sleep 25; tail -n 30 /var/log/asterisk/messages* 2>/dev/null | grep -iE "zadarma|380966|cause|answer|reject|forbidden" | tail -10
