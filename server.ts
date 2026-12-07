import express from 'express';
import http from 'http';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type { BioDockProject, CollaboratorPresence } from './src/types/biodock.ts';
import { createSeedProject, PROTEIN_TARGETS } from './src/data/presets.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'projects.json');

interface StoreFile {
  projects: Record<string, BioDockProject>;
}

const projectsMap = new Map<string, BioDockProject>();

async function ensureStoreLoaded(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as StoreFile;
    if (parsed && parsed.projects) {
      for (const [id, project] of Object.entries(parsed.projects)) {
        projectsMap.set(id, project);
      }
    }
  } catch {
    // Seed initial projects if store does not exist yet
    const seed1 = createSeedProject('BIODOCK-6LU7');
    const egfr = PROTEIN_TARGETS[1];
    const seed2: BioDockProject = {
      ...createSeedProject('BIODOCK-1M17'),
      id: 'BIODOCK-1M17',
      name: 'EGFR T790M Resistance Study',
      description: 'Comparing Erlotinib binding in wild-type vs T790M gatekeeper EGFR kinase.',
      targetId: egfr.id,
      customSequence: egfr.sequence,
      variantSequence: egfr.sequence.slice(0, 93) + 'M' + egfr.sequence.slice(94),
      selectedLigandId: egfr.defaultLigandId,
      selectedResidueIndex: 94,
      dockingHistory: [],
      annotations: [
        {
          id: 'ann-egfr-1',
          residueIndex: 94,
          residueLabel: 'Thr94 (T790)',
          author: 'Course Staff',
          category: 'Mutation',
          note: 'Gatekeeper threonine controls access to the hydrophobic ATP back pocket.',
          createdAt: new Date().toISOString(),
        },
      ],
    };
    projectsMap.set(seed1.id, seed1);
    projectsMap.set(seed2.id, seed2);
    await persistStore();
  }
}

let writeQueue: Promise<void> = Promise.resolve();

function persistStore(): Promise<void> {
  const payload: StoreFile = {
    projects: Object.fromEntries(projectsMap.entries()),
  };
  const json = JSON.stringify(payload, null, 2);
  writeQueue = writeQueue.then(async () => {
    const tmpPath = `${STORE_PATH}.tmp`;
    await fs.writeFile(tmpPath, json, 'utf-8');
    await fs.rename(tmpPath, STORE_PATH);
  });
  return writeQueue;
}

interface ConnectedClient {
  ws: WebSocket;
  projectId: string;
  presence: CollaboratorPresence;
}

const roomClients = new Map<string, Set<ConnectedClient>>();

function getRoomPresence(projectId: string): CollaboratorPresence[] {
  const clients = roomClients.get(projectId);
  if (!clients) return [];
  return Array.from(clients).map((c) => c.presence);
}

function broadcastToRoom(projectId: string, message: unknown, excludeWs?: WebSocket): void {
  const clients = roomClients.get(projectId);
  if (!clients) return;
  const serialized = JSON.stringify(message);
  for (const client of clients) {
    if (client.ws !== excludeWs && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

async function startServer() {
  await ensureStoreLoaded();

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://localhost:3000');
    const projectId = (url.searchParams.get('projectId') || 'BIODOCK-6LU7').slice(0, 64);
    const clientName = (url.searchParams.get('name') || 'Researcher').slice(0, 48);
    const role = (url.searchParams.get('role') || 'Student').slice(0, 32);
    const clientId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    if (!projectsMap.has(projectId)) {
      projectsMap.set(projectId, createSeedProject(projectId));
      void persistStore();
    }

    const clientInfo: ConnectedClient = {
      ws,
      projectId,
      presence: {
        clientId,
        name: clientName,
        role,
        activeTab: 'workspace',
        selectedResidue: null,
        joinedAt: new Date().toISOString(),
      },
    };

    if (!roomClients.has(projectId)) {
      roomClients.set(projectId, new Set());
    }
    roomClients.get(projectId)!.add(clientInfo);

    // Send initial authoritative state + presence
    const currentProject = projectsMap.get(projectId)!;
    ws.send(
      JSON.stringify({
        type: 'project:init',
        project: currentProject,
        presence: getRoomPresence(projectId),
        clientId,
      })
    );

    broadcastToRoom(
      projectId,
      {
        type: 'presence:update',
        presence: getRoomPresence(projectId),
      },
      ws
    );

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type: string;
          patch?: Partial<BioDockProject>;
          activeTab?: string;
          selectedResidue?: number | null;
          name?: string;
        };

        if (msg.type === 'presence:cursor') {
          if (typeof msg.activeTab === 'string') {
            clientInfo.presence.activeTab = msg.activeTab.slice(0, 32);
          }
          if (msg.selectedResidue === null || typeof msg.selectedResidue === 'number') {
            clientInfo.presence.selectedResidue = msg.selectedResidue;
          }
          if (typeof msg.name === 'string' && msg.name.trim()) {
            clientInfo.presence.name = msg.name.trim().slice(0, 48);
          }
          broadcastToRoom(projectId, {
            type: 'presence:update',
            presence: getRoomPresence(projectId),
          });
          return;
        }

        if (msg.type === 'project:update' && msg.patch) {
          const existing = projectsMap.get(projectId);
          if (!existing) return;

          const updated: BioDockProject = {
            ...existing,
            ...msg.patch,
            id: existing.id,
            version: existing.version + 1,
            updatedAt: new Date().toISOString(),
            updatedBy: clientInfo.presence.name,
          };

          projectsMap.set(projectId, updated);
          await persistStore();

          broadcastToRoom(projectId, {
            type: 'project:synced',
            project: updated,
            senderId: clientId,
          });
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => {
      const set = roomClients.get(projectId);
      if (set) {
        set.delete(clientInfo);
        if (set.size === 0) {
          roomClients.delete(projectId);
        } else {
          broadcastToRoom(projectId, {
            type: 'presence:update',
            presence: getRoomPresence(projectId),
          });
        }
      }
    });
  });

  // REST Cloud Storage Endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', projects: projectsMap.size });
  });

  app.get('/api/projects', (_req, res) => {
    const summaries = Array.from(projectsMap.values()).map((p) => ({
      id: p.id,
      name: p.name,
      targetId: p.targetId,
      updatedAt: p.updatedAt,
      updatedBy: p.updatedBy,
      version: p.version,
      runsCount: p.dockingHistory.length,
      annotationsCount: p.annotations.length,
      activeCollaborators: getRoomPresence(p.id).length,
    }));
    res.json({ projects: summaries });
  });

  app.get('/api/projects/:id', (req, res) => {
    const id = req.params.id.slice(0, 64);
    let project = projectsMap.get(id);
    if (!project) {
      project = createSeedProject(id);
      projectsMap.set(id, project);
      void persistStore();
    }
    res.json({ project, presence: getRoomPresence(id) });
  });

  app.post('/api/projects', async (req, res) => {
    const body = req.body as {
      id?: string;
      name?: string;
      description?: string;
      targetId?: string;
      author?: string;
    };
    const cleanId =
      (body.id || `BIODOCK-${Math.random().toString(36).slice(2, 6).toUpperCase()}`)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 48) || `BIODOCK-${Date.now().toString(36).toUpperCase()}`;

    const target =
      PROTEIN_TARGETS.find((t) => t.id === body.targetId) || PROTEIN_TARGETS[0];

    const newProject: BioDockProject = {
      ...createSeedProject(cleanId),
      id: cleanId,
      name: (body.name || `${target.pdbId} Discovery Pipeline`).slice(0, 96),
      description: (body.description || target.notes).slice(0, 320),
      targetId: target.id,
      customSequence: target.sequence,
      variantSequence: target.knownResistanceMutation
        ? target.sequence.slice(0, target.knownResistanceMutation.position - 1) +
          target.knownResistanceMutation.mutant +
          target.sequence.slice(target.knownResistanceMutation.position)
        : target.sequence,
      selectedLigandId: target.defaultLigandId,
      selectedResidueIndex: target.activeSiteResidues[0] ?? 1,
      dockingHistory: [],
      annotations: [],
      updatedBy: (body.author || 'Researcher').slice(0, 48),
      updatedAt: new Date().toISOString(),
      version: 1,
    };

    projectsMap.set(cleanId, newProject);
    await persistStore();
    res.status(201).json({ project: newProject });
  });

  app.put('/api/projects/:id', async (req, res) => {
    const id = req.params.id.slice(0, 64);
    const existing = projectsMap.get(id) || createSeedProject(id);
    const patch = req.body as Partial<BioDockProject>;

    const updated: BioDockProject = {
      ...existing,
      ...patch,
      id,
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
    };
    projectsMap.set(id, updated);
    await persistStore();
    broadcastToRoom(id, { type: 'project:synced', project: updated });
    res.json({ project: updated });
  });

  // Vite dev middleware or production static serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`BioDock server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start BioDock server:', err);
  process.exit(1);
});
