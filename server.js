
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const cron = require("node-cron");

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "change-this-before-deploying";

const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

fs.mkdirSync(DATA_DIR, { recursive: true });

if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(
    DB_FILE,
    JSON.stringify({
      users: [],
      chats: [],
      posts: [],
      settings: {}
    }, null, 2)
  );
}

const readDB = () => JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
const writeDB = (db) =>
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function auth(req, res, next) {
  const token =
    req.cookies.aawap_token ||
    (req.headers.authorization || "").replace(/^Bearer /, "");

  if (!token) {
    return res.status(401).json({ error: "Please sign in." });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "Session expired. Please sign in again."
    });
  }
}

function safeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt
  };
}

function id() {
  return crypto.randomUUID();
}

// HEALTH CHECK
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    app: "AAWAP",
    time: new Date().toISOString()
  });
});

// REGISTER
app.post("/api/auth/register", async (req, res) => {
  try {
    const { name, email, password } = req.body || {};

    if (!name || !email || !password || password.length < 8) {
      return res.status(400).json({
        error: "Name, email and password of at least 8 characters are required."
      });
    }

    const db = readDB();
    const normalized = String(email).trim().toLowerCase();

    if (db.users.some(u => u.email === normalized)) {
      return res.status(409).json({
        error: "Email already registered."
      });
    }

    const user = {
      id: id(),
      name: String(name).trim(),
      email: normalized,
      passwordHash: await bcrypt.hash(password, 12),
      role:
        normalized === String(process.env.ADMIN_EMAIL || "").toLowerCase()
          ? "admin"
          : "user",
      createdAt: new Date().toISOString()
    };

    db.users.push(user);
    writeDB(db);

    res.cookie("aawap_token", signToken(user), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 7 * 86400000
    });

    res.json({ user: safeUser(user) });

  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// LOGIN
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const db = readDB();

    const user = db.users.find(
      u => u.email === String(email || "").trim().toLowerCase()
    );

    if (!user || !(await bcrypt.compare(password || "", user.passwordHash))) {
      return res.status(401).json({
        error: "Incorrect email or password."
      });
    }

    res.cookie("aawap_token", signToken(user), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 7 * 86400000
    });

    res.json({ user: safeUser(user) });

  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// LOGOUT
app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie("aawap_token");
  res.json({ ok: true });
});

// CURRENT USER
app.get("/api/me", auth, (req, res) => {
  const user = readDB().users.find(u => u.id === req.user.id);

  if (!user) {
    return res.status(404).json({ error: "User not found." });
  }

  res.json({ user: safeUser(user) });
});

// DASHBOARD
app.get("/api/dashboard", auth, (req, res) => {
  const db = readDB();

  res.json({
    chats: db.chats.filter(x => x.userId === req.user.id).length,
    posts: db.posts.filter(x => x.userId === req.user.id).length,
    scheduled: db.posts.filter(
      x => x.userId === req.user.id && x.status === "scheduled"
    ).length,

    integrations: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      instagram: Boolean(
        process.env.META_ACCESS_TOKEN && process.env.INSTAGRAM_USER_ID
      ),
      facebook: Boolean(
        process.env.META_ACCESS_TOKEN && process.env.META_PAGE_ID
      ),
      whatsappCloud: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN &&
        process.env.WHATSAPP_PHONE_NUMBER_ID
      )
    }
  });
});

// CHAT HISTORY
app.get("/api/chats", auth, (req, res) => {
  const items = readDB().chats.filter(
    x => x.userId === req.user.id
  );

  res.json({ chats: items });
});

app.post("/api/chats", auth, (req, res) => {
  const { assistant = "neha", message } = req.body || {};

  if (!message) {
    return res.status(400).json({
      error: "Message is required."
    });
  }

  const db = readDB();

  const item = {
    id: id(),
    userId: req.user.id,
    assistant,
    message,
    reply: "",
    createdAt: new Date().toISOString()
  };

  db.chats.push(item);
  writeDB(db);

  res.json({ chat: item });
});

// GEMINI AI ENGINE
async function gemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is missing. Add it in Render Environment."
    );
  }

  // Automatically replace the retired model.
  const configuredModel = String(
    process.env.GEMINI_MODEL || ""
  ).trim();

  const model =
    !configuredModel ||
    configuredModel === "gemini-2.0-flash"
      ? "gemini-3.8-flash"
      : configuredModel;

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${encodeURIComponent(model)}:generateContent`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 2048
      }
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `Gemini API error: ${response.status}`
    );
  }

  const result = data.candidates?.[0]?.content?.parts
    ?.map(p => p.text || "")
    .join("")
    .trim();

  if (!result) {
    throw new Error("Gemini returned an empty response.");
  }

  return result;
}

// NEHA AI AND ARYA AI
app.post("/api/ai/chat", auth, async (req, res) => {
  try {
    const { assistant = "neha", message } = req.body || {};

    if (!message || !String(message).trim()) {
      return res.status(400).json({
        error: "Message is required."
      });
    }

    const persona =
      assistant === "arya"
        ? "You are Arya, a practical business and customer-support assistant. Give actionable, ethical business advice."
        : "You are Neha, a friendly personal AI assistant. Be helpful and clear.";

    const reply = await gemini(
      `${persona}\nUser message: ${message}`
    );

    const db = readDB();

    db.chats.push({
      id: id(),
      userId: req.user.id,
      assistant,
      message,
      reply,
      createdAt: new Date().toISOString()
    });

    writeDB(db);

    res.json({ reply });

  } catch (e) {
    console.error("AI Chat Error:", e.message);
    res.status(502).json({ error: e.message });
  }
});

// AI MARKETING POST GENERATOR
app.post("/api/ai/post", auth, async (req, res) => {
  try {
    const {
      business,
      topic,
      platform = "Instagram",
      language = "English"
    } = req.body || {};

    if (!topic || !String(topic).trim()) {
      return res.status(400).json({
        error: "Post topic is required."
      });
    }

    const prompt = `
You are an expert digital marketing strategist and copywriter.

Create one engaging and original marketing post.

Business Name: ${business || "Not specified"}
Post Topic: ${topic}
Platform: ${platform}
Language: ${language}

Requirements:
1. Write an attractive headline.
2. Write an engaging marketing caption.
3. Include a clear call to action.
4. Add relevant hashtags.
5. Use natural language.
6. Do not invent discounts, offers or business claims.
7. Format the result so it is ready to copy and publish.

Return only the finished marketing post.
`;

    const content = await gemini(prompt);

    res.json({
      success: true,
      content
    });

  } catch (e) {
    console.error("Marketing Generator Error:", e.message);

    res.status(502).json({
      success: false,
      error: e.message
    });
  }
});

// SAVED POSTS
app.get("/api/posts", auth, (req, res) => {
  res.json({
    posts: readDB().posts.filter(
      p => p.userId === req.user.id
    )
  });
});

app.post("/api/posts", auth, (req, res) => {
  const {
    content,
    platform = "draft",
    scheduledAt = null
  } = req.body || {};

  if (!content) {
    return res.status(400).json({
      error: "Post content is required."
    });
  }

  const db = readDB();

  const post = {
    id: id(),
    userId: req.user.id,
    content,
    platform,
    scheduledAt,
    status: scheduledAt ? "scheduled" : "draft",
    createdAt: new Date().toISOString()
  };

  db.posts.push(post);
  writeDB(db);

  res.json({ post });
});

app.delete("/api/posts/:id", auth, (req, res) => {
  const db = readDB();
  const before = db.posts.length;

  db.posts = db.posts.filter(
    p => !(p.id === req.params.id && p.userId === req.user.id)
  );

  writeDB(db);

  res.json({
    deleted: before !== db.posts.length
  });
});

// FACEBOOK PUBLISHING
async function graphPost(platform, content) {
  const token = process.env.META_ACCESS_TOKEN;
  const version = process.env.META_GRAPH_VERSION || "v22.0";

  if (!token) {
    throw new Error("Meta access token is not configured.");
  }

  if (platform === "facebook") {
    if (!process.env.META_PAGE_ID) {
      throw new Error("META_PAGE_ID is not configured.");
    }

    const url =
      `https://graph.facebook.com/${version}/` +
      `${process.env.META_PAGE_ID}/feed`;

    const r = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        message: content,
        access_token: token
      })
    });

    const d = await r.json();

    if (!r.ok) {
      throw new Error(
        d.error?.message || "Facebook publishing failed."
      );
    }

    return d;
  }

  throw new Error(
    "Instagram publishing requires an eligible professional account and media URL."
  );
}

app.post("/api/publish", auth, async (req, res) => {
  try {
    const { platform, content } = req.body || {};

    if (!content || !["facebook"].includes(platform)) {
      return res.status(400).json({
        error: "Currently supported: Facebook text posts. Instagram requires its official media workflow."
      });
    }

    res.json({
      result: await graphPost(platform, content)
    });

  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// WHATSAPP CLOUD API
app.post("/api/whatsapp/send", auth, async (req, res) => {
  const { to, message } = req.body || {};

  if (!to || !message) {
    return res.status(400).json({
      error: "Recipient number and message are required."
    });
  }

  if (
    !process.env.WHATSAPP_ACCESS_TOKEN ||
    !process.env.WHATSAPP_PHONE_NUMBER_ID
  ) {
    return res.status(400).json({
      error: "Configure WhatsApp Cloud API credentials first."
    });
  }

  try {
    const version = process.env.META_GRAPH_VERSION || "v22.0";

    const r = await fetch(
      `https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { body: message }
        })
      }
    );

    const d = await r.json();

    if (!r.ok) {
      throw new Error(
        d.error?.message || "WhatsApp send failed."
      );
    }

    res.json({ result: d });

  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// ADMIN USERS
app.get("/api/admin/users", auth, (req, res) => {
  if (req.user.role !== "admin") {
    return res.status(403).json({
      error: "Admin access required."
    });
  }

  res.json({
    users: readDB().users.map(safeUser)
  });
});

// SCHEDULER
cron.schedule("* * * * *", () => {
  try {
    const db = readDB();
    let changed = false;

    for (const post of db.posts) {
      if (
        post.status === "scheduled" &&
        post.scheduledAt &&
        new Date(post.scheduledAt) <= new Date()
      ) {
        post.status = "due_for_review";
        changed = true;
      }
    }

    if (changed) {
      writeDB(db);
    }

  } catch (e) {
    console.error("Scheduler Error:", e.message);
  }
});

// WEBSITE
app.get("*", (_req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

// START SERVER
app.listen(PORT, () => {
  console.log(`AAWAP AI running on port ${PORT}`);
});
