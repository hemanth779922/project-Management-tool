const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = 5002;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- Database helpers ---
const DB_PATH = path.join(__dirname, 'db.json');

function readDB() {
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  return JSON.parse(raw);
}

function writeDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function generateId(prefix = '') {
  return prefix + crypto.randomUUID();
}

// --- HTTP server wrapping Express for WebSocket upgrade ---
const server = http.createServer(app);

// --- WebSocket server ---
const wss = new WebSocketServer({ server });

function broadcast(event) {
  const message = JSON.stringify(event);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(message);
    }
  });
}

wss.on('connection', (ws) => {
  console.log('WebSocket client connected');
  ws.on('close', () => console.log('WebSocket client disconnected'));
});

// ===================== API ROUTES =====================

// --- AUTH ---
app.post('/api/auth/register', (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }

    const db = readDB();
    const existing = db.users.find((u) => u.email === email);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const initials = name.split(' ').map((w) => w[0]).join('').toUpperCase();
    const user = {
      id: generateId(),
      name,
      email,
      password: hashPassword(password),
      avatar: `https://api.dicebear.com/7.x/initials/svg?seed=${initials}`
    };

    db.users.push(user);
    writeDB(db);

    const { password: _, ...safeUser } = user;
    res.status(201).json(safeUser);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const db = readDB();
    const user = db.users.find((u) => u.email === email);
    if (!user || user.password !== hashPassword(password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const { password: _, ...safeUser } = user;
    res.json(safeUser);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// --- USERS ---
app.get('/api/users', (req, res) => {
  const db = readDB();
  const users = db.users.map(({ password, ...u }) => u);
  res.json(users);
});

// --- PROJECTS ---
app.get('/api/projects', (req, res) => {
  const db = readDB();
  res.json(db.projects);
});

app.post('/api/projects', (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'Project name is required' });
    }

    const db = readDB();
    const project = {
      id: 'proj-' + (db.projects.length + 1) + '-' + Date.now(),
      name,
      description: description || '',
      createdAt: new Date().toISOString()
    };

    db.projects.push(project);
    writeDB(db);

    res.status(201).json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// --- TASKS ---
app.get('/api/tasks', (req, res) => {
  const db = readDB();
  const { projectId } = req.query;
  let tasks = db.tasks;
  if (projectId) {
    tasks = tasks.filter((t) => t.projectId === projectId);
  }
  res.json(tasks);
});

app.post('/api/tasks', (req, res) => {
  try {
    const { projectId, title, description, priority, assigneeId } = req.body;
    if (!projectId || !title) {
      return res.status(400).json({ error: 'projectId and title are required' });
    }

    const db = readDB();
    const assignee = db.users.find((u) => u.id === assigneeId);

    const task = {
      id: 'task-' + Date.now(),
      projectId,
      title,
      description: description || '',
      status: 'todo',
      priority: priority || 'Medium',
      assigneeId: assigneeId || null,
      assigneeName: assignee ? assignee.name : null,
      comments: [],
      createdAt: new Date().toISOString()
    };

    db.tasks.push(task);
    writeDB(db);

    broadcast({ type: 'TASK_CREATED', payload: task });
    res.status(201).json(task);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.patch('/api/tasks/:id', (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const db = readDB();
    const taskIndex = db.tasks.findIndex((t) => t.id === id);

    if (taskIndex === -1) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const oldStatus = db.tasks[taskIndex].status;

    // If assigneeId is updated, also update assigneeName
    if (updates.assigneeId !== undefined) {
      const assignee = db.users.find((u) => u.id === updates.assigneeId);
      updates.assigneeName = assignee ? assignee.name : null;
    }

    db.tasks[taskIndex] = { ...db.tasks[taskIndex], ...updates };
    writeDB(db);

    const updatedTask = db.tasks[taskIndex];
    const eventType = updates.status && updates.status !== oldStatus ? 'TASK_MOVED' : 'TASK_UPDATED';
    broadcast({ type: eventType, payload: updatedTask });

    res.json(updatedTask);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.delete('/api/tasks/:id', (req, res) => {
  try {
    const { id } = req.params;
    const db = readDB();
    const taskIndex = db.tasks.findIndex((t) => t.id === id);

    if (taskIndex === -1) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const deletedTask = db.tasks.splice(taskIndex, 1)[0];
    writeDB(db);

    broadcast({ type: 'TASK_DELETED', payload: deletedTask });
    res.json({ message: 'Task deleted', task: deletedTask });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// --- COMMENTS ---
app.post('/api/tasks/:id/comments', (req, res) => {
  try {
    const { id } = req.params;
    const { userId, text } = req.body;

    if (!userId || !text) {
      return res.status(400).json({ error: 'userId and text are required' });
    }

    const db = readDB();
    const task = db.tasks.find((t) => t.id === id);

    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const user = db.users.find((u) => u.id === userId);
    const comment = {
      id: 'comment-' + Date.now(),
      userId,
      userName: user ? user.name : 'Unknown',
      text,
      createdAt: new Date().toISOString()
    };

    task.comments.push(comment);
    writeDB(db);

    broadcast({ type: 'COMMENT_ADDED', payload: { taskId: id, comment } });
    res.status(201).json(comment);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// --- Start server ---
server.listen(PORT, () => {
  console.log(`🚀 Project Management server running on http://localhost:${PORT}`);
  console.log(`📡 WebSocket server ready on ws://localhost:${PORT}`);
});
