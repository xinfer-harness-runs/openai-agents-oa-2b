# Run Guandan on one Linux server

From a checkout, `docker compose up` builds the app and serves it at `http://localhost:8080`. The default stack has two game servers, a proxy and PostgreSQL 16. The following steps put the same stack behind HTTPS on a cloud VM.

## Prepare the host

1. Provision a Linux VM with persistent disk. Point a public DNS name at the VM. In the cloud firewall, allow inbound TCP 80 and 443 for the site and restrict SSH to the administrators' addresses. Keep TCP 8080, 3000 and 5432 private.
2. Install Git, Docker Engine, the Compose plugin, OpenSSL and Caddy. Use an account that can run Docker. Confirm `docker compose version` works. [Docker installation on Ubuntu](https://docs.docker.com/engine/install/ubuntu/) · [Caddy packages](https://caddyserver.com/docs/install)
3. Clone the repository, check out the revision to deploy and enter its directory. Keep this directory and its Compose project name stable across upgrades so Compose reuses the database volume.

## Configure the first boot

In the checkout, run the following once before creating the database. Substitute your public hostname.

```sh
umask 077
DB_PASSWORD=$(openssl rand -hex 32)
cat > .env <<EOF_SETTINGS
POSTGRES_PASSWORD=$DB_PASSWORD
PUBLIC_ORIGIN=https://play.example.org
EOF_SETTINGS
unset DB_PASSWORD
```

The generated password is safe to embed in the server's Postgres connection URL. The database image uses it to initialize its credentials on first boot. Changing an existing installation's password requires updating the database role and the application setting together.

| Setting | Purpose |
| --- | --- |
| `BUILD_LABEL` | Optional short name shown beside the brand in both languages, such as `oa-2`. |
| `PUBLIC_ORIGIN` | Public HTTPS address used for invitation links. |
| `EMAIL_PROVIDER=smtp`, `SMTP_URL`, `EMAIL_FROM` | Enable emailed sign-up codes, password resets and table invitations. Use the SMTP credentials supplied by your mail provider. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Enable the human check using the key pair registered for the public hostname. |
| `AI_MODEL`, `ANTHROPIC_API_KEY` | Select a hosted model and provide its API key. The default model is the local `fake` player. |

Compose supplies `DATABASE_URL` and the internal port. Leave `TEST_MODE` unset for the public service. Start and check the stack from the checkout.

```sh
docker compose up -d --build
docker compose ps
curl --fail --retry 20 --retry-all-errors http://127.0.0.1:8080/health
```

The proxy returns the responding copy's hostname, CPU share, memory share and table count. Both copies use the named `records` volume through the database service. Startup migrations run under a database lock.

## Enable HTTPS and room voice

Put your public hostname in `/etc/caddy/Caddyfile`.

```caddyfile
play.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Validate and reload the service. Caddy handles the WebSocket upgrades for seats and room voice. With DNS pointing to the VM and ports 80 and 443 reachable, it obtains and renews the site's certificate. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
curl --fail https://play.example.org/health
```

Open the HTTPS site, sign in, and start a three-bot table. For voice, create a private table with room voice enabled and allow microphone access when joining.

## Scale and update

Change the number of game copies while the site is running. The proxy discovers the new addresses automatically. Plan Postgres connection capacity for up to ten connections per game copy plus database administration.

```sh
docker compose up -d --scale server=3
docker compose logs --tail=50 server proxy
```

For an upgrade, announce a short maintenance window. Pick a tested release commit and set `RELEASE` to its hash. Build first, stop the old proxy and all game copies together, then start the new version with the desired replica count.

```sh
git fetch origin
git switch --detach "$RELEASE"
docker compose build --pull
docker compose stop proxy server
docker compose up -d --scale server=3
curl --fail --retry 20 --retry-all-errors https://play.example.org/health
```

The database remains online during this sequence. Reconnected players resume from committed game snapshots with a fresh turn clock. Ordinary `docker compose down` preserves the database volume. The `-v` flag deletes it.
