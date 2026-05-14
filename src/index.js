import "dotenv/config";
import {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  ActivityType,
} from "discord.js";

const token = process.env.DISCORD_BOT_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token) throw new Error("Missing DISCORD_BOT_TOKEN environment variable");
if (!clientId) throw new Error("Missing DISCORD_CLIENT_ID environment variable");
if (!guildId) throw new Error("Missing DISCORD_GUILD_ID environment variable");

// --- In-memory state ---
const queue = new Set();    // Set<userId> — users waiting for a match
const sessions = new Map(); // userId -> { threadId, partnerId, guildId }
let totalMatches = 0;

// --- Button IDs ---
const BTN_START_CHAT = "start_chat";
const BTN_STOP_CHAT  = "stop_chat";

// --- Welcome embed + buttons ---
function buildWelcomeMessage() {
  const embed = new EmbedBuilder()
    .setTitle("🌐  Anonymous Chat Roulette")
    .setDescription(
      "### Meet someone new — right now.\n" +
      "Instantly connect with a **random member** of this server inside a **private thread** that only you two can see.\n\n" +
      "No usernames shown to each other. No profiles. No pressure. Just an honest conversation with a stranger who might become a friend. 💫"
    )
    .addFields(
      {
        name: "✨  How it works",
        value:
          "> **1.** Press **Start a Chat** to join the queue\n" +
          "> **2.** The moment someone else joins, you're paired instantly\n" +
          "> **3.** A private thread opens — only you and your match can see it\n" +
          "> **4.** Chat freely. Skip to someone new, or leave whenever you like.",
        inline: false,
      },
      {
        name: "⌨️  Slash commands",
        value:
          "`/chat` · join queue   " +
          "`/skip` · new match   " +
          "`/stop` · end session   " +
          "`/leave` · leave queue   " +
          "`/stats` · view stats",
        inline: false,
      }
    )
    .setColor(0x57f287)
    .setFooter({
      text: "🔒  Conversations are private  •  Identities stay anonymous  •  Sessions end when you leave the thread",
    });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(BTN_START_CHAT)
      .setLabel("Start a Chat")
      .setStyle(ButtonStyle.Success)
      .setEmoji("🎲"),
    new ButtonBuilder()
      .setCustomId(BTN_STOP_CHAT)
      .setLabel("Stop Chat")
      .setStyle(ButtonStyle.Danger)
      .setEmoji("🛑")
  );

  return { embeds: [embed], components: [row] };
}

// --- Slash command definitions ---
const commands = [
  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Post the pinned welcome message with the Start a Chat button in this channel")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder()
    .setName("chat")
    .setDescription("Join the queue to be paired with a random stranger in a private thread"),
  new SlashCommandBuilder()
    .setName("skip")
    .setDescription("End your current chat and immediately search for a new match"),
  new SlashCommandBuilder()
    .setName("stop")
    .setDescription("End your current chat session"),
  new SlashCommandBuilder()
    .setName("leave")
    .setDescription("Leave the matchmaking queue before being paired"),
  new SlashCommandBuilder()
    .setName("stats")
    .setDescription("View matchmaking statistics"),
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show all available commands"),
].map((cmd) => cmd.toJSON());

async function registerCommands() {
  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
  console.log(`Slash commands registered to guild ${guildId}.`);
}

// --- Discord client ---
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

// --- Shared helpers ---

async function endSession(userId, reason) {
  const session = sessions.get(userId);
  if (!session) return;

  const { threadId, partnerId, guildId } = session;
  sessions.delete(userId);
  sessions.delete(partnerId);

  try {
    const guild = await client.guilds.fetch(guildId);
    const thread = await guild.channels.fetch(threadId);
    if (thread) {
      await thread.send(`**Chat ended.** ${reason}\nUse \`/chat\` or the button in the channel to find a new match.`);
      await thread.setArchived(true);
    }
  } catch {
    // Thread may already be deleted or inaccessible
  }
}

async function matchUsers(user1Id, user2Id, guild, channel) {
  totalMatches++;

  const thread = await channel.threads.create({
    name: `chat-${totalMatches}`,
    type: ChannelType.PrivateThread,
    reason: "Matchmaking session",
  });

  await thread.members.add(user1Id);
  await thread.members.add(user2Id);

  sessions.set(user1Id, { threadId: thread.id, partnerId: user2Id, guildId: guild.id });
  sessions.set(user2Id, { threadId: thread.id, partnerId: user1Id, guildId: guild.id });

  await thread.send(
    [
      `## You've been matched! 🎲`,
      `<@${user1Id}> and <@${user2Id}> — say hello!`,
      ``,
      `- \`/skip\` — find a new match`,
      `- \`/stop\` — end the session`,
    ].join("\n")
  );

  return thread;
}

/**
 * Core queue/match logic shared by /chat and the Start a Chat button.
 * Returns { content } for the ephemeral reply, and optionally { thread }.
 */
async function handleJoinQueue(user, guild, channel, deferFn) {
  if (sessions.has(user.id)) {
    return {
      content: "You are already in an active session. Use `/skip` to find a new match or `/stop` to end it.",
    };
  }
  if (queue.has(user.id)) {
    return { content: "You are already in the queue. Hang tight..." };
  }

  const waitingUserId = [...queue].find((id) => id !== user.id);

  if (waitingUserId) {
    queue.delete(waitingUserId);
    await deferFn();
    try {
      const thread = await matchUsers(user.id, waitingUserId, guild, channel);
      return { content: `Match found! Head to your private thread: ${thread}`, deferred: true };
    } catch (err) {
      console.error("Error creating match:", err);
      queue.add(waitingUserId);
      return {
        content: "Failed to create a private thread. Make sure the bot has the **Manage Threads** permission in this channel.",
        deferred: true,
      };
    }
  } else {
    queue.add(user.id);
    return { content: "Added to the queue. Waiting for someone to match with..." };
  }
}

// --- Event handlers ---

client.once("clientReady", async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);

  readyClient.user.setPresence({
    status: "online",
    activities: [{ name: "for strangers to connect", type: ActivityType.Watching }],
  });

  try {
    await registerCommands();
  } catch (err) {
    console.error("Failed to register commands:", err);
  }
});

async function safeReply(interaction, payload) {
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(payload);
    } else {
      await interaction.reply({ ...payload, ephemeral: true });
    }
  } catch (err) {
    console.error("Failed to send reply:", err);
  }
}

client.on("interactionCreate", async (interaction) => {
  // Top-level guard — always acknowledge so Discord never shows "interaction failed"
  try {
    await handleInteraction(interaction);
  } catch (err) {
    console.error("Unhandled interaction error:", err);
    await safeReply(interaction, { content: "Something went wrong. Please try again." });
  }
});

async function handleInteraction(interaction) {
  const { user, guild } = interaction;

  if (!guild) {
    if (interaction.isRepliable()) {
      await interaction.reply({ content: "This bot only works inside a server.", ephemeral: true });
    }
    return;
  }

  // Fetch the full channel object — interaction.channel can be partial or null
  const channel = interaction.channel?.isTextBased?.()
    ? interaction.channel
    : await guild.channels.fetch(interaction.channelId).catch(() => null);

  if (!channel) {
    return safeReply(interaction, { content: "Could not resolve the channel. Please try again." });
  }

  // ── Button: Start a Chat ─────────────────────────────────────────────────
  if (interaction.isButton() && interaction.customId === BTN_START_CHAT) {
    let deferred = false;
    const result = await handleJoinQueue(user, guild, channel, async () => {
      deferred = true;
      await interaction.deferReply({ ephemeral: true });
    });

    if (deferred) {
      return interaction.editReply({ content: result.content });
    }
    return interaction.reply({ content: result.content, ephemeral: true });
  }

  // ── Button: Stop Chat ────────────────────────────────────────────────────
  if (interaction.isButton() && interaction.customId === BTN_STOP_CHAT) {
    if (queue.has(user.id)) {
      queue.delete(user.id);
      return interaction.reply({ content: "You've left the queue.", ephemeral: true });
    }
    if (!sessions.has(user.id)) {
      return interaction.reply({
        content: "You don't have an active session or queue position to stop.",
        ephemeral: true,
      });
    }
    await interaction.deferReply({ ephemeral: true });
    await endSession(user.id, "Your match partner ended the session.");
    return interaction.editReply({ content: "Session ended. Press **Start a Chat** whenever you're ready for a new match." });
  }

  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  // /setup ──────────────────────────────────────────────────────────────────
  if (commandName === "setup") {
    await interaction.deferReply({ ephemeral: true });
    try {
      const msg = await channel.send(buildWelcomeMessage());
      await msg.pin();
      return interaction.editReply({ content: `Welcome message posted and pinned: ${msg.url}` });
    } catch (err) {
      console.error("Setup error:", err);
      return interaction.editReply({
        content: "Failed to post or pin the message. Make sure the bot has **Send Messages** and **Manage Messages** permissions here.",
      });
    }
  }

  // /help ───────────────────────────────────────────────────────────────────
  if (commandName === "help") {
    return interaction.reply({
      content: [
        "## Matchmaking Bot",
        "",
        "`/chat` — Join the queue to be paired with a random stranger in a private thread",
        "`/skip` — End your current chat and immediately search for a new match",
        "`/stop` — End your current chat session",
        "`/leave` — Leave the queue before being paired",
        "`/stats` — View bot statistics",
        "`/help` — Show this message",
        "`/setup` — (Admins) Post the pinned welcome message in this channel",
      ].join("\n"),
      ephemeral: true,
    });
  }

  // /stats ──────────────────────────────────────────────────────────────────
  if (commandName === "stats") {
    return interaction.reply({
      content: [
        "## Matchmaking Stats",
        `- Total matches made: **${totalMatches}**`,
        `- Users in queue: **${queue.size}**`,
        `- Active sessions: **${Math.floor(sessions.size / 2)}**`,
      ].join("\n"),
      ephemeral: true,
    });
  }

  // /leave ──────────────────────────────────────────────────────────────────
  if (commandName === "leave") {
    if (!queue.has(user.id)) {
      return interaction.reply({ content: "You are not in the queue. Use `/chat` to join.", ephemeral: true });
    }
    queue.delete(user.id);
    return interaction.reply({ content: "You've left the queue.", ephemeral: true });
  }

  // /stop ───────────────────────────────────────────────────────────────────
  if (commandName === "stop") {
    if (!sessions.has(user.id)) {
      return interaction.reply({
        content: "You are not in an active session. Use `/chat` to find a match.",
        ephemeral: true,
      });
    }
    await interaction.deferReply({ ephemeral: true });
    await endSession(user.id, "Your match partner ended the session.");
    return interaction.editReply({ content: "Session ended. Use `/chat` to find a new match." });
  }

  // /chat ───────────────────────────────────────────────────────────────────
  if (commandName === "chat") {
    let deferred = false;
    const result = await handleJoinQueue(user, guild, channel, async () => {
      deferred = true;
      await interaction.deferReply({ ephemeral: true });
    });

    if (deferred) {
      return interaction.editReply({ content: result.content });
    }
    return interaction.reply({ content: result.content, ephemeral: true });
  }

  // /skip ───────────────────────────────────────────────────────────────────
  if (commandName === "skip") {
    if (queue.has(user.id)) {
      return interaction.reply({
        content: "You are in the queue, not in a session. Use `/leave` to leave the queue.",
        ephemeral: true,
      });
    }
    if (!sessions.has(user.id)) {
      return interaction.reply({
        content: "You are not in an active session. Use `/chat` to find a match.",
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    await endSession(user.id, "Your match partner skipped to find a new match.");

    const waitingUserId = [...queue].find((id) => id !== user.id);

    if (waitingUserId) {
      queue.delete(waitingUserId);
      try {
        const thread = await matchUsers(user.id, waitingUserId, guild, channel);
        return interaction.editReply({ content: `Skipped! New match found: ${thread}` });
      } catch (err) {
        console.error("Error creating match on skip:", err);
        queue.add(user.id);
        return interaction.editReply({ content: "Added back to the queue. Waiting for a new match..." });
      }
    } else {
      queue.add(user.id);
      return interaction.editReply({ content: "Skipped! Added back to the queue. Waiting for a new match..." });
    }
  }
}

client.login(token);
