# Installing SilentFiles

## Linux and macOS

```sh
curl -fsSL https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.sh | sh
```

The script picks the build for your processor (x86_64 or arm64), compares its checksum with `SHA256SUMS` from the same
release and puts one file into `~/.local/bin`. It needs no administrator rights.

In a terminal it then offers to start SilentFiles. Say yes, choose a folder (`~/SilentFiles` if you just press Enter), and the
setup page opens in your browser. It asks for the code from the terminal. An update, a script, or a sign-in as root gets no
such question. To only install:

```sh
curl -fsSL https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.sh | sh -s -- --install-only
```

### Setup on a server

The setup page opens only on the computer that runs SilentFiles, or through a tunnel to it. Over SSH, the first start prints the
command for the tunnel. Run it on your own computer, then open the address that it names:

```sh
ssh -N -L 18097:127.0.0.1:8097 you@your-server
```

A code works once, for 15 minutes. For a new one, run this on the server with the same folder. SilentFiles goes on running:

```sh
silentfiles --setup-code ~/Documents
```

If a proxy with HTTPS is ready already, name its address to allow the setup there:
`SILENTFILES_SETUP=https://files.example.com`.

## Termux (Android)

The same command, in Termux. Run `termux-setup-storage` once if you want to open the shared storage:

```sh
silentfiles ~/storage/shared
```

There is a build for arm64 only. Android may stop programs in the background; `termux-wake-lock` keeps Termux running.

## Windows

```powershell
irm https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.ps1 | iex
```

It adds its folder to your PATH. The program is not signed, so Windows may ask before it runs for the first time.

## Docker

Download [compose.yaml](../compose.yaml), change the folder and the user in it, then:

```sh
docker compose up -d
docker compose logs
```

The log shows the password of the first start. The container runs without root, with a read-only system and without extra
rights. The `user` line must be the owner of your files (`id -u` and `id -g`), or SilentFiles can't change them. If you change
the user, give it the data volume too:

```sh
docker compose run --rm --user root --cap-add CHOWN --entrypoint chown silentfiles -R 1000:1000 /data
```

## Settings for the installer

| Variable | Meaning |
|---|---|
| `SILENTFILES_VERSION` | A version such as `v1.0.0`. Without it, the latest. |
| `SILENTFILES_BIN` | The folder to install into. |
| `SILENTFILES_DOWNLOAD` | Another place to download from: an address, or a folder with the files of a release. |
| `SILENTFILES_START` | `no` installs without the question about the first start (Linux, macOS and Termux). |

## From source

```sh
git clone https://github.com/Silent-Protocol-Inc/SilentFiles
cd SilentFiles
cargo build --release
```

This needs Rust 1.100 and a C compiler. `docker build -t silentfiles .` builds the image without either.

## Open it from other devices

SilentFiles listens only on your own computer and does not do HTTPS itself. To reach it from elsewhere, put a reverse proxy
with a certificate in front, and keep the port closed to everyone else.

**Caddy**

```
files.example.com {
    reverse_proxy 127.0.0.1:8097
}
```

**nginx**

```nginx
server {
    listen 443 ssl;
    server_name files.example.com;
    # ssl_certificate and ssl_certificate_key go here

    client_max_body_size 0;
    proxy_request_buffering off;

    location / {
        proxy_pass http://127.0.0.1:8097;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 1h;
    }
}
```

For the drive, the proxy also has to pass on every method, such as `PROPFIND` and `MOVE`. Caddy and nginx do that by themselves.

The proxy has to send `X-Forwarded-Proto` and the original `Host`, so that the cookie is marked as secure and passkeys work. If
the proxy runs on another computer or outside the container, also set `SILENTFILES_PROXY=yes`, or every visitor counts as the
same address.

Without a domain, an SSH tunnel does it: `ssh -L 8097:127.0.0.1:8097 your-server`, then open <http://localhost:8097>.

### With the check of Cloudflare

When Cloudflare checks visitors, a passed check lasts as long as **Challenge Passage** in its security settings says, 30 minutes unless
you change it. After that the open page loads again by itself and Cloudflare shows its check. With unsaved text, an upload, music or an
open window, the page stays and offers to pass the check in a new tab.

## Start with the computer

**Linux (systemd)**, as `~/.config/systemd/user/silentfiles.service`:

```ini
[Unit]
Description=SilentFiles

[Service]
ExecStart=%h/.local/bin/silentfiles %h/Documents
Restart=on-failure
NoNewPrivileges=yes

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now silentfiles
loginctl enable-linger   # keeps it running while you are signed out
journalctl --user -u silentfiles   # shows the first password
```

**macOS**, as `~/Library/LaunchAgents/silentfiles.plist`, with your own name in the paths:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>silentfiles</string>
  <key>ProgramArguments</key>
  <array><string>/Users/you/.local/bin/silentfiles</string><string>/Users/you/Documents</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
```

Start it once by hand and finish the setup, then `launchctl load ~/Library/LaunchAgents/silentfiles.plist`.

**Windows**: start it once by hand and finish the setup, then in PowerShell:

```powershell
$run = New-ScheduledTaskAction -Execute (Get-Command silentfiles).Source -Argument "`"$HOME\Documents`""
Register-ScheduledTask SilentFiles -Action $run -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)
```

## Update

Open **About and updates**, at the top of the settings or behind **More** on a phone, and press **Check for updates**. SilentFiles replaces itself if it may write to the folder that
it is installed in. To go back, put `silentfiles.previous` in its place and restart.

Or run the install command again and restart SilentFiles. With Docker: `docker compose pull && docker compose up -d`. Settings and
sign-ins stay.

## Remove

Delete the program and its [data folder](configuration.md#files-on-disk). Your own files are not touched. If you deleted
something, `.trash` stays in the folder that you served.
