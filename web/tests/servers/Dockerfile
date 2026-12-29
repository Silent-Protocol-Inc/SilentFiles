# Three real servers for tests/servers.mjs: OpenSSH (22), an FTP server without encryption and without MLSD (21), and one
# that insists on encryption (2121). Only for tests: the password is public.
FROM debian:trixie-slim
# Debian lets only one FTP server be installed, so the second one is only unpacked.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssh-server vsftpd openssl libacl1 libattr1 libcap2 libhiredis1.1.0 libidn2-0 libmemcached11t64 libmemcachedutil2t64 libncursesw6 libpcre2-8-0 libpcre2-posix3 libsodium23 \
  && cd /tmp && apt-get download proftpd-core proftpd-mod-crypto && for package in proftpd-*.deb; do dpkg-deb -x "$package" /; done && rm proftpd-*.deb \
  && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --shell /bin/bash tester && echo 'tester:correct horse' | chpasswd
COPY start.sh /start.sh
EXPOSE 21 22 2121 40000-40040
CMD ["bash", "/start.sh"]
