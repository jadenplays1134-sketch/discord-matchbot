# discord-matchbot

A Discord bot that randomly pairs users in private threads for anonymous one-on-one chats.

## Features

- **/chat** — Join the queue to be paired with a random stranger
- **/skip** — End current chat and find a new match immediately
- **/stop** — End your current chat session
- **/leave** — Leave the queue before being paired
- **/stats** — View bot statistics (matches, queue size, active sessions)
- **/help** — Show all commands
- **/setup** — (Admins) Post the pinned welcome embed with Start/Stop buttons

## Setup

1. Create an application at https://discord.com/developers/applications
2. Under **Bot**: copy the token → `DISCORD_BOT_TOKEN`
3. Under **General Information**: copy the Application ID → `DISCORD_CLIENT_ID`
4. Copy your server/guild ID → `DISCORD_GUILD_ID`
5. Copy `.env.example` to `.env` and fill in the values

## Run

```bash
npm install
node src/index.js
# or with auto-restart:
node --watch src/index.js
```

## Requirements

- Node.js 18+
- Bot permissions: `Manage Threads`, `Send Messages`, `Create Private Threads`
- Bot scopes: `bot`, `applications.commands`

## Notes

- State is in-memory — restarting the bot clears all sessions and the queue
- Slash commands are registered guild-only on startup (instant propagation)
