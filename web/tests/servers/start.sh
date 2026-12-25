#!/usr/bin/env bash
set -eu
for name in sftp ftp ftps; do install -d -o tester -g tester "/home/tester/$name"; done
install -d -m 700 -o tester -g tester /home/tester/.ssh
ln -sfn /etc /home/tester/sftp/way-out

mkdir -p /run/sshd /var/run/vsftpd/empty
ssh-keygen -A
/usr/sbin/sshd -o PasswordAuthentication=yes -o KbdInteractiveAuthentication=no

cat > /tmp/vsftpd.conf <<'CONF'
listen=YES
background=YES
anonymous_enable=NO
local_enable=YES
write_enable=YES
local_umask=022
seccomp_sandbox=NO
pasv_min_port=40000
pasv_max_port=40020
secure_chroot_dir=/var/run/vsftpd/empty
pam_service_name=vsftpd
CONF
vsftpd /tmp/vsftpd.conf

openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=servers -keyout /tmp/key.pem -out /tmp/cert.pem 2>/dev/null
chmod 600 /tmp/key.pem
cat > /tmp/proftpd.conf <<'CONF'
ModulePath /usr/lib/proftpd
LoadModule mod_xfer.c
LoadModule mod_ls.c
LoadModule mod_tls.c
ServerName test
ServerType standalone
DefaultServer on
Port 2121
PassivePorts 40021 40040
UseIPv6 off
User nobody
Group nogroup
AuthOrder mod_auth_unix.c
RequireValidShell off
WtmpLog off
TransferLog none
TLSEngine on
TLSRequired on
TLSRSACertificateFile /tmp/cert.pem
TLSRSACertificateKeyFile /tmp/key.pem
CONF
mkdir -p /run/proftpd /var/log/proftpd
exec proftpd --nodaemon --config /tmp/proftpd.conf
