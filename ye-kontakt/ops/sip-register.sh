#!/bin/bash
# Тримає внутрішній 100 АТС Zadarma зареєстрованим з цього (українського) сервера,
# щоб Zadarma бачила українську IP на початку дзвінка. Пароль — з кабінету (внутрішній 100).
set -e
read -s -p "Пароль внутрішнього 100: " P; echo
apt-get update -q && apt-get install -y -q baresip-core
mkdir -p /etc/baresip
cat > /etc/baresip/config <<CFG
module_path /usr/lib/baresip/modules
sip_listen 185.65.245.228:5060
net_prefer_ipv6 no
module g711.so
module_app account.so
module_app menu.so
CFG
echo "<sip:612007-100@pbx.zadarma.com;transport=udp>;auth_pass=$P;regint=300;answermode=manual" > /etc/baresip/accounts
chmod 600 /etc/baresip/accounts
cat > /etc/systemd/system/sipreg.service <<SVC
[Unit]
Description=Zadarma ext 100 registration
After=network-online.target
[Service]
ExecStart=/usr/bin/baresip -f /etc/baresip
Restart=always
StandardInput=null
[Install]
WantedBy=multi-user.target
SVC
command -v ufw >/dev/null && ufw allow 5060/udp || true
systemctl daemon-reload && systemctl enable sipreg && systemctl restart sipreg
sleep 8; journalctl -u sipreg -n 15 --no-pager | grep -iE "regist|200|401|403|fail|error" || journalctl -u sipreg -n 15 --no-pager
