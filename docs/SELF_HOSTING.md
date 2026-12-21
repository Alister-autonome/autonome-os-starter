# Self-hosting with Docker

The same app as the Cloudflare deploy, as one Node server with everything in one SQLite file. Run it on your own
computer as a local tool for your agents, or on any server.

```bash
cp .env.example .env     # optional: set MCP_API_KEY to use /mcp
docker compose up -d
```

Open <http://localhost:8787> and create your account. The first account is the owner; nobody else can sign up unless
you list them in `ALLOWED_EMAILS`.

## Use it from your agents (MCP)

Set `MCP_API_KEY` in `.env`, then `docker compose up -d` again.

```bash
claude mcp add --transport http autonome http://localhost:8787/mcp --header "Authorization: Bearer YOUR_MCP_API_KEY"
```

Any client that speaks Streamable HTTP MCP works the same way: Cursor, VS Code, Claude Desktop (through
`npx -y mcp-remote`).

## Without Docker

Node 24 or newer:

```bash
pnpm install
pnpm run build:node
DATA_DIR=./data pnpm run start:node
```

## Settings

All optional, set in `.env` (see `.env.example`):

| Setting | What it does |
| :--- | :--- |
| `AUTH_REQUIRED` | `true` by default in Docker: everything needs a signed-in account. |
| `ALLOWED_EMAILS` | Who may sign in. Unset: only the first account. |
| `MCP_API_KEY` | The key agents send to use `/mcp`. Without it `/mcp` is closed. |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Any OpenAI-compatible API, including Ollama on your own machine. |
| `PUBLIC_URL` | The address people use, when it isn't `http://localhost:8787`. |
| `TRUST_PROXY` | `true` only behind a proxy that sets `X-Forwarded-For`, so rate limits see real visitors. |
| `DATA_DIR`, `DATABASE_PATH`, `PORT`, `HOST` | Where data lives and where the server listens. |
| `BETTER_AUTH_SECRET` | Optional. Unset, the server makes its own and keeps it in the database. |

## Your data

- Everything is in `/data/autonome.sqlite` inside the `autonome-data` volume. Back up that one volume.
- Stop the server before copying the file, or use `sqlite3 autonome.sqlite ".backup copy.sqlite"`.
- A workflow run that was going when the server stopped carries on when it starts again, without repeating anything
  it had already done.

## Putting it on a network

- Put HTTPS in front (Caddy, nginx, or a cloud load balancer), set `PUBLIC_URL` to the https address, and keep
  `AUTH_REQUIRED=true`.
- A workflow's own web calls can't reach private addresses (`localhost`, `10.x`, `192.168.x`, cloud metadata), however
  a name resolves. MCP servers and shell bridges are yours to point anywhere, so only the owner can add them.
- One server, one SQLite file. Don't run two copies on the same file.
- Without `PUBLIC_URL` the server answers only to `localhost`, `127.0.0.1` and `[::1]`, so a web page can't reach it by
  pointing a name of its own at your machine. Set `PUBLIC_URL` to use any other name.
- A run stopped mid-step can repeat that one step when it carries on (the step happened, but wasn't recorded yet).
  Every earlier step is not repeated.

## Not the same as Cloudflare

- No published-site domains of its own: sites are served at `/sites/<name>` on this server.
- AI uses the API you configure instead of Workers AI.
