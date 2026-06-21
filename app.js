/* =============================================
   VORTEX BOARD — Frontend Application
   ============================================= */

const API = '';
const STATUSES = ['todo', 'in_progress', 'review', 'done'];
const STATUS_LABELS = {
  todo: 'To Do',
  in_progress: 'In Progress',
  review: 'Review',
  done: 'Done'
};

// --- State ---
let currentUser = null;
let currentProject = null;
let projects = [];
let tasks = [];
let users = [];
let selectedTaskId = null;
let ws = null;
let wsReconnectTimer = null;

// =============================================
// INITIALIZATION
// =============================================

document.addEventListener('DOMContentLoaded', () => {
  // Check stored session
  const stored = localStorage.getItem('vortex_user');
  if (stored) {
    try {
      currentUser = JSON.parse(stored);
      showApp();
    } catch {
      showAuth();
    }
  } else {
    showAuth();
  }
});

function showAuth() {
  document.getElementById('authScreen').style.display = 'flex';
  document.getElementById('appLayout').style.display = 'none';
}

function showApp() {
  document.getElementById('authScreen').style.display = 'none';
  document.getElementById('appLayout').style.display = 'flex';
  updateUserUI();
  loadUsers();
  loadProjects();
  connectWebSocket();
}

function updateUserUI() {
  if (!currentUser) return;
  document.getElementById('sidebarUserName').textContent = currentUser.name;
  document.getElementById('sidebarUserEmail').textContent = currentUser.email;
  document.getElementById('sidebarAvatar').innerHTML = `<img src="${currentUser.avatar}" alt="${currentUser.name}">`;
}

// =============================================
// AUTH
// =============================================

function switchAuthTab(tab) {
  document.querySelectorAll('.auth-tab').forEach((el) => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  document.getElementById('loginForm').style.display = tab === 'login' ? 'block' : 'none';
  document.getElementById('registerForm').style.display = tab === 'register' ? 'block' : 'none';
  hideAuthError();
}

function showAuthError(msg) {
  const el = document.getElementById('authError');
  el.textContent = msg;
  el.classList.add('visible');
}

function hideAuthError() {
  document.getElementById('authError').classList.remove('visible');
}

async function handleLogin(e) {
  e.preventDefault();
  hideAuthError();
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;

  try {
    const res = await fetch(`${API}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');

    currentUser = data;
    localStorage.setItem('vortex_user', JSON.stringify(data));
    showApp();
  } catch (err) {
    showAuthError(err.message);
  }
}

async function handleRegister(e) {
  e.preventDefault();
  hideAuthError();
  const name = document.getElementById('registerName').value.trim();
  const email = document.getElementById('registerEmail').value.trim();
  const password = document.getElementById('registerPassword').value;

  try {
    const res = await fetch(`${API}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed');

    currentUser = data;
    localStorage.setItem('vortex_user', JSON.stringify(data));
    showApp();
  } catch (err) {
    showAuthError(err.message);
  }
}

function handleLogout() {
  currentUser = null;
  currentProject = null;
  tasks = [];
  localStorage.removeItem('vortex_user');
  if (ws) ws.close();
  showAuth();
}

// =============================================
// DATA LOADING
// =============================================

async function loadUsers() {
  try {
    const res = await fetch(`${API}/api/users`);
    users = await res.json();
    populateAssigneeDropdowns();
  } catch (err) {
    console.error('Failed to load users:', err);
  }
}

async function loadProjects() {
  try {
    const res = await fetch(`${API}/api/projects`);
    projects = await res.json();
    renderProjectList();
    if (projects.length > 0 && !currentProject) {
      selectProject(projects[0]);
    }
  } catch (err) {
    console.error('Failed to load projects:', err);
  }
}

async function loadTasks(projectId) {
  try {
    const res = await fetch(`${API}/api/tasks?projectId=${projectId}`);
    tasks = await res.json();
    renderBoard();
  } catch (err) {
    console.error('Failed to load tasks:', err);
  }
}

// =============================================
// PROJECT LIST
// =============================================

function renderProjectList() {
  const list = document.getElementById('projectList');
  list.innerHTML = projects.map((p) => `
    <div class="project-item ${currentProject && currentProject.id === p.id ? 'active' : ''}"
         onclick="selectProject(${escapeAttr(JSON.stringify(p))})">
      <span class="project-dot"></span>
      <span>${escapeHtml(p.name)}</span>
    </div>
  `).join('');
}

function selectProject(project) {
  currentProject = project;
  document.getElementById('currentProjectName').textContent = project.name;
  renderProjectList();
  loadTasks(project.id);
}

// =============================================
// KANBAN BOARD RENDERING
// =============================================

function renderBoard() {
  const board = document.getElementById('kanbanBoard');
  const grouped = {};
  STATUSES.forEach((s) => grouped[s] = []);
  tasks.forEach((t) => {
    if (grouped[t.status]) grouped[t.status].push(t);
  });

  const totalTasks = tasks.length;
  document.getElementById('taskCountBadge').textContent = `${totalTasks} task${totalTasks !== 1 ? 's' : ''}`;

  board.innerHTML = STATUSES.map((status) => {
    const columnTasks = grouped[status];
    return `
      <div class="kanban-column" data-status="${status}"
           ondragover="handleDragOver(event)" ondragenter="handleDragEnter(event)"
           ondragleave="handleDragLeave(event)" ondrop="handleDrop(event, '${status}')">
        <div class="column-header">
          <div class="column-header-left">
            <span class="column-status-dot ${status}"></span>
            <span class="column-title">${STATUS_LABELS[status]}</span>
            <span class="column-count">${columnTasks.length}</span>
          </div>
          <button class="btn-add-task" onclick="openCreateTask('${status}')" title="Add task">＋</button>
        </div>
        <div class="column-body" data-status="${status}"
             ondragover="handleDragOver(event)" ondrop="handleDrop(event, '${status}')">
          ${columnTasks.length === 0 ? `
            <div class="empty-column">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>
              <span>No tasks yet</span>
            </div>
          ` : columnTasks.map((task) => renderTaskCard(task)).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function renderTaskCard(task) {
  const priorityClass = task.priority ? task.priority.toLowerCase() : 'medium';
  const commentCount = task.comments ? task.comments.length : 0;

  return `
    <div class="task-card" draggable="true" data-task-id="${task.id}"
         ondragstart="handleDragStart(event, '${task.id}')"
         ondragend="handleDragEnd(event)"
         onclick="openTaskDetail('${task.id}')">
      <div class="task-card-header">
        <span class="task-title">${escapeHtml(task.title)}</span>
        <span class="priority-badge ${priorityClass}">${escapeHtml(task.priority || 'Medium')}</span>
      </div>
      <div class="task-card-footer">
        <div class="task-assignee">
          ${task.assigneeId ? `
            <div class="task-assignee-avatar">
              <img src="${getAvatarUrl(task.assigneeId, task.assigneeName)}" alt="">
            </div>
            <span class="task-assignee-name">${escapeHtml(task.assigneeName || 'Unknown')}</span>
          ` : `<span class="task-assignee-name" style="color:var(--text-muted)">Unassigned</span>`}
        </div>
        <div class="task-comments-count">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
          ${commentCount}
        </div>
      </div>
    </div>
  `;
}

// =============================================
// DRAG AND DROP
// =============================================

let draggedTaskId = null;

function handleDragStart(e, taskId) {
  draggedTaskId = taskId;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', taskId);
  // Delay adding dragging class for visual effect
  requestAnimationFrame(() => {
    e.target.classList.add('dragging');
  });
}

function handleDragEnd(e) {
  e.target.classList.remove('dragging');
  draggedTaskId = null;
  // Remove drag-over from all columns
  document.querySelectorAll('.kanban-column').forEach((col) => col.classList.remove('drag-over'));
}

function handleDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
}

function handleDragEnter(e) {
  e.preventDefault();
  const column = e.target.closest('.kanban-column');
  if (column) column.classList.add('drag-over');
}

function handleDragLeave(e) {
  const column = e.target.closest('.kanban-column');
  if (column) {
    // Only remove if actually leaving the column
    const rect = column.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      column.classList.remove('drag-over');
    }
  }
}

async function handleDrop(e, newStatus) {
  e.preventDefault();
  const column = e.target.closest('.kanban-column');
  if (column) column.classList.remove('drag-over');

  const taskId = e.dataTransfer.getData('text/plain') || draggedTaskId;
  if (!taskId) return;

  const task = tasks.find((t) => t.id === taskId);
  if (!task || task.status === newStatus) return;

  try {
    const res = await fetch(`${API}/api/tasks/${taskId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });

    if (res.ok) {
      const updatedTask = await res.json();
      const idx = tasks.findIndex((t) => t.id === taskId);
      if (idx >= 0) tasks[idx] = updatedTask;
      renderBoard();
      showToast(`Task moved to ${STATUS_LABELS[newStatus]}`);
    }
  } catch (err) {
    console.error('Failed to move task:', err);
  }
}

// =============================================
// TASK CRUD
// =============================================

let createTaskDefaultStatus = 'todo';

function openCreateTask(status) {
  createTaskDefaultStatus = status || 'todo';
  document.getElementById('createTaskForm').reset();
  openModal('createTaskModal');
}

async function handleCreateTask(e) {
  e.preventDefault();
  if (!currentProject) return showToast('Select a project first');

  const title = document.getElementById('newTaskTitle').value.trim();
  const description = document.getElementById('newTaskDesc').value.trim();
  const priority = document.getElementById('newTaskPriority').value;
  const assigneeId = document.getElementById('newTaskAssignee').value;

  try {
    const res = await fetch(`${API}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: currentProject.id,
        title,
        description,
        priority,
        assigneeId: assigneeId || null
      })
    });

    if (res.ok) {
      const newTask = await res.json();
      // If the default status was not 'todo', immediately move it
      if (createTaskDefaultStatus !== 'todo') {
        await fetch(`${API}/api/tasks/${newTask.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: createTaskDefaultStatus })
        });
      }
      closeModal('createTaskModal');
      await loadTasks(currentProject.id);
      showToast('Task created successfully');
    }
  } catch (err) {
    console.error('Failed to create task:', err);
  }
}

function openTaskDetail(taskId) {
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;

  selectedTaskId = taskId;
  document.getElementById('detailTaskTitle').textContent = task.title;
  document.getElementById('detailTaskDesc').innerHTML = `<p>${escapeHtml(task.description || 'No description')}</p>`;
  document.getElementById('detailTaskStatus').value = task.status;
  document.getElementById('detailTaskPriority').value = task.priority || 'Medium';
  document.getElementById('detailTaskAssignee').value = task.assigneeId || '';

  renderComments(task);
  openModal('taskDetailModal');
}

function renderComments(task) {
  const list = document.getElementById('commentsList');
  if (!task.comments || task.comments.length === 0) {
    list.innerHTML = '<div class="empty-column"><span>No comments yet</span></div>';
    return;
  }

  list.innerHTML = task.comments.map((c) => `
    <div class="comment-item">
      <div class="comment-avatar">
        <img src="${getAvatarUrl(c.userId, c.userName)}" alt="">
      </div>
      <div class="comment-content">
        <span class="comment-author">${escapeHtml(c.userName)}</span>
        <span class="comment-time">${formatTime(c.createdAt)}</span>
        <div class="comment-text">${escapeHtml(c.text)}</div>
      </div>
    </div>
  `).join('');

  // Scroll to bottom
  list.scrollTop = list.scrollHeight;
}

async function handleDetailUpdate() {
  if (!selectedTaskId) return;

  const status = document.getElementById('detailTaskStatus').value;
  const priority = document.getElementById('detailTaskPriority').value;
  const assigneeId = document.getElementById('detailTaskAssignee').value;

  try {
    const res = await fetch(`${API}/api/tasks/${selectedTaskId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, priority, assigneeId: assigneeId || null })
    });

    if (res.ok) {
      const updated = await res.json();
      const idx = tasks.findIndex((t) => t.id === selectedTaskId);
      if (idx >= 0) tasks[idx] = updated;
      renderBoard();
    }
  } catch (err) {
    console.error('Failed to update task:', err);
  }
}

async function handleDeleteTask() {
  if (!selectedTaskId) return;
  if (!confirm('Are you sure you want to delete this task?')) return;

  try {
    const res = await fetch(`${API}/api/tasks/${selectedTaskId}`, { method: 'DELETE' });
    if (res.ok) {
      tasks = tasks.filter((t) => t.id !== selectedTaskId);
      closeModal('taskDetailModal');
      renderBoard();
      showToast('Task deleted');
    }
  } catch (err) {
    console.error('Failed to delete task:', err);
  }
}

async function handleAddComment() {
  if (!selectedTaskId || !currentUser) return;
  const input = document.getElementById('commentInput');
  const text = input.value.trim();
  if (!text) return;

  try {
    const res = await fetch(`${API}/api/tasks/${selectedTaskId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: currentUser.id, text })
    });

    if (res.ok) {
      input.value = '';
      await loadTasks(currentProject.id);
      const task = tasks.find((t) => t.id === selectedTaskId);
      if (task) renderComments(task);
      showToast('Comment added');
    }
  } catch (err) {
    console.error('Failed to add comment:', err);
  }
}

// =============================================
// PROJECTS CRUD
// =============================================

async function handleCreateProject(e) {
  e.preventDefault();
  const name = document.getElementById('newProjectName').value.trim();
  const description = document.getElementById('newProjectDesc').value.trim();

  try {
    const res = await fetch(`${API}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description })
    });

    if (res.ok) {
      const newProj = await res.json();
      projects.push(newProj);
      selectProject(newProj);
      closeModal('createProjectModal');
      document.getElementById('createProjectForm').reset();
      showToast('Project created');
    }
  } catch (err) {
    console.error('Failed to create project:', err);
  }
}

// =============================================
// WEBSOCKET
// =============================================

function connectWebSocket() {
  if (ws) ws.close();

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}`);

  ws.onopen = () => {
    console.log('WebSocket connected');
    document.getElementById('wsDot').classList.add('connected');
    document.getElementById('wsLabel').textContent = 'Live';
  };

  ws.onclose = () => {
    console.log('WebSocket disconnected');
    document.getElementById('wsDot').classList.remove('connected');
    document.getElementById('wsLabel').textContent = 'Reconnecting...';
    // Auto-reconnect after 3 seconds
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = setTimeout(connectWebSocket, 3000);
  };

  ws.onerror = (err) => {
    console.error('WebSocket error:', err);
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      handleWSEvent(data);
    } catch (err) {
      console.error('Failed to parse WS message:', err);
    }
  };
}

function handleWSEvent(event) {
  const { type, payload } = event;

  switch (type) {
    case 'TASK_CREATED':
      if (currentProject && payload.projectId === currentProject.id) {
        // Only add if not already present
        if (!tasks.find((t) => t.id === payload.id)) {
          tasks.push(payload);
          renderBoard();
        }
      }
      break;

    case 'TASK_UPDATED':
    case 'TASK_MOVED': {
      const idx = tasks.findIndex((t) => t.id === payload.id);
      if (idx >= 0) {
        tasks[idx] = payload;
        renderBoard();
        // If detail modal is open for this task, update it
        if (selectedTaskId === payload.id) {
          openTaskDetail(payload.id);
        }
      }
      break;
    }

    case 'TASK_DELETED': {
      const idx = tasks.findIndex((t) => t.id === payload.id);
      if (idx >= 0) {
        tasks.splice(idx, 1);
        renderBoard();
        if (selectedTaskId === payload.id) {
          closeModal('taskDetailModal');
        }
      }
      break;
    }

    case 'COMMENT_ADDED': {
      const task = tasks.find((t) => t.id === payload.taskId);
      if (task) {
        if (!task.comments) task.comments = [];
        if (!task.comments.find((c) => c.id === payload.comment.id)) {
          task.comments.push(payload.comment);
          renderBoard();
          if (selectedTaskId === payload.taskId) {
            renderComments(task);
          }
        }
      }
      break;
    }
  }
}

// =============================================
// MODAL MANAGEMENT
// =============================================

function openModal(id) {
  document.getElementById(id).classList.add('active');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('active');
  if (id === 'taskDetailModal') selectedTaskId = null;
}

function handleOverlayClick(e, id) {
  if (e.target === e.currentTarget) closeModal(id);
}

// =============================================
// UI HELPERS
// =============================================

function populateAssigneeDropdowns() {
  const options = '<option value="">Unassigned</option>' +
    users.map((u) => `<option value="${u.id}">${escapeHtml(u.name)}</option>`).join('');
  document.getElementById('newTaskAssignee').innerHTML = options;
  document.getElementById('detailTaskAssignee').innerHTML = options;
}

function getAvatarUrl(userId, name) {
  const user = users.find((u) => u.id === userId);
  if (user && user.avatar) return user.avatar;
  const initials = (name || 'U').split(' ').map((w) => w[0]).join('');
  return `https://api.dicebear.com/7.x/initials/svg?seed=${initials}`;
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/'/g, '&#39;').replace(/"/g, '&quot;');
}

function formatTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById('toast');
  document.getElementById('toastMessage').textContent = msg;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3000);
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

// Allow Enter key to submit comments
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && document.activeElement.id === 'commentInput') {
    e.preventDefault();
    handleAddComment();
  }
});
