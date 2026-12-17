import { encodeMessage } from '../../shared/messages';
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  sidebars,
  sidebarPreferencesSchema,
  parseLayout,
  Sidebar,
  type SidebarPreferences,
  type Panel,
  type Project,
} from '../../shared/model';
import { dispatchableTypeSchema, panelTypeSchema } from '../../shared/panel-types';
import { forgeIdSchema, type RepositoryReference } from '../../shared/forge/forge';
import type { DispatchRecord } from '../dispatch';
import {
  storageMessageIdSchema,
  storageMessageSchema,
  storageWorkerDataSchema,
  type StorageReply,
  type StorageRequest,
  type StoredContent,
} from './storage-protocol';
import { toErrorMessage } from '../../shared/caught-error';

const { file } = storageWorkerDataSchema.parse(workerData);
const db = new DatabaseSync(file);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, layout TEXT);
  CREATE TABLE IF NOT EXISTS panels (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), agent TEXT NOT NULL, position INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), active_project TEXT, navigation TEXT);
  CREATE TABLE IF NOT EXISTS bound_repositories (project_id TEXT PRIMARY KEY REFERENCES projects(id), forge TEXT NOT NULL, host TEXT NOT NULL,
    repository_id TEXT NOT NULL, path TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS forge_sidebar (id INTEGER PRIMARY KEY CHECK(id=1), preferences TEXT NOT NULL);
  -- Dispatch Records with the skill dispatched. Records earlier versions stored without the skill, in \`dispatches\`,
  -- cannot show it: that table is dropped, and nothing else with it. This table has no foreign key because an earlier
  -- version deletes projects without knowing it: its rows are read only for projects that exist.
  CREATE TABLE IF NOT EXISTS dispatches_with_skill (project_id TEXT NOT NULL, forge TEXT NOT NULL, host TEXT NOT NULL,
    repository_id TEXT NOT NULL, path TEXT NOT NULL, issue INTEGER NOT NULL, dispatched_at TEXT NOT NULL, agent TEXT NOT NULL,
    skill TEXT NOT NULL, text TEXT NOT NULL, session_id TEXT NOT NULL);
  DROP TABLE IF EXISTS dispatches;
  -- Bindings and dispatches stored without the repository's ID cannot name it: their projects are bound again
  -- (docs/adr/0006-forges-sit-behind-an-interface.md).
  DROP TABLE IF EXISTS repository_bindings;
  DROP TABLE IF EXISTS dispatch_records;
`);

const projectRowSchema = z.object({ id: z.string(), name: z.string(), directory: z.string(), layout: z.unknown() });
const panelRowSchema = z.object({ id: z.string(), agent: z.unknown() });
const dispatchRowSchema = z.object({
  project_id: z.string(),
  project_name: z.string(),
  issue: z.number(),
  dispatched_at: z.string(),
  agent: z.unknown(),
  skill: z.string(),
  text: z.string(),
  session_id: z.string(),
});
const filledSchema = z.string().min(1);

interface StoredProject {
  id: string;
  name: string;
}

const createProjectDataError = (project: StoredProject, field: string) =>
  new Error(encodeMessage('projectDataInvalid', { file, field, id: project.id, name: project.name }));

interface RowSource {
  table: string;
  project: StoredProject;
}

function readRow<Row>(schema: z.ZodType<Row>, stored: Record<string, unknown>, { table, project }: RowSource) {
  const row = schema.safeParse(stored);
  if (!row.success) throw createProjectDataError(project, `${table}.${String(row.error.issues[0]?.path[0])}`);
  return row.data;
}

function readProject(row: Record<string, unknown>): Project {
  const source = { table: 'projects', project: { id: String(row.id), name: String(row.name) } };
  const { id, name, directory, layout: storedLayout } = readRow(projectRowSchema, row, source);
  const residentPanels = db
    .prepare('SELECT id, agent FROM panels WHERE project_id=? ORDER BY position')
    .all(id)
    .map((stored): Panel => {
      const panel = readRow(panelRowSchema, stored, { table: 'panels', project: { id, name } });
      const type = panelTypeSchema.safeParse(panel.agent);
      if (!type.success) throw createProjectDataError({ id, name }, 'panels.agent');
      return { id: panel.id, type: type.data };
    });
  let layout;
  try {
    layout = parseLayout(JSON.parse(z.string().parse(storedLayout)), residentPanels);
  } catch {
    throw createProjectDataError({ id, name }, 'layout');
  }
  return { id, name, directory, layout, residentPanels };
}

function readRepository(table: string, row: Record<string, unknown>, project: StoredProject): RepositoryReference {
  const filled = (field: string) => {
    const value = filledSchema.safeParse(row[field]);
    if (!value.success) throw createProjectDataError(project, `${table}.${field}`);
    return value.data;
  };
  const forge = forgeIdSchema.safeParse(row.forge);
  if (!forge.success) throw createProjectDataError(project, `${table}.forge`);
  return { forge: forge.data, host: filled('host'), id: filled('repository_id'), path: filled('path') };
}

function readBindings(projects: Project[]): Record<string, RepositoryReference> {
  const bindings: Record<string, RepositoryReference> = {};
  const read = db.prepare('SELECT * FROM bound_repositories WHERE project_id=?');
  for (const project of projects) {
    const row = read.get(project.id);
    if (row) bindings[project.id] = readRepository('bound_repositories', row, project);
  }
  return bindings;
}

function readDispatchRecords(): DispatchRecord[] {
  return db
    .prepare(
      `SELECT dispatches_with_skill.*, projects.name AS project_name FROM dispatches_with_skill
      JOIN projects ON projects.id = dispatches_with_skill.project_id ORDER BY dispatches_with_skill.rowid`,
    )
    .all()
    .map(stored => {
      const project = { id: String(stored.project_id), name: String(stored.project_name) };
      const row = readRow(dispatchRowSchema, stored, { table: 'dispatches_with_skill', project });
      const repository = readRepository('dispatches_with_skill', stored, project);
      const panelType = dispatchableTypeSchema.safeParse(row.agent);
      if (!panelType.success) throw createProjectDataError(project, 'dispatches_with_skill.agent');
      return {
        projectId: project.id,
        repository,
        issue: row.issue,
        dispatchedAt: row.dispatched_at,
        panelType: panelType.data,
        skill: row.skill,
        text: row.text,
        sessionId: row.session_id,
      };
    });
}

const sidebarStorage: Record<Sidebar, { read: string; write: string; location: string }> = {
  navigation: {
    location: 'navigation',
    read: 'SELECT navigation AS preferences FROM workspace WHERE id=1',
    write:
      'INSERT INTO workspace (id, navigation) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET navigation=excluded.navigation',
  },
  forgeSidebar: {
    location: 'forge_sidebar',
    read: 'SELECT preferences FROM forge_sidebar WHERE id=1',
    write: 'INSERT INTO forge_sidebar VALUES (1,?) ON CONFLICT(id) DO UPDATE SET preferences=excluded.preferences',
  },
};

function readSidebar(sidebar: Sidebar): SidebarPreferences {
  const { read, location: field } = sidebarStorage[sidebar];
  const stored = db.prepare(read).get()?.preferences;
  if (stored === null || stored === undefined) return sidebars[sidebar].defaults;
  try {
    return sidebarPreferencesSchema.parse(JSON.parse(z.string().parse(stored)));
  } catch {
    throw new Error(encodeMessage('sidebarDataInvalid', { file, field }));
  }
}

function runInTransaction(write: () => void) {
  db.exec('BEGIN IMMEDIATE');
  try {
    write();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function saveRepositoryBinding(projectId: string, repository: RepositoryReference) {
  db.prepare(
    `INSERT INTO bound_repositories VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET forge=excluded.forge, host=excluded.host,
    repository_id=excluded.repository_id, path=excluded.path`,
  ).run(projectId, repository.forge, repository.host, repository.id, repository.path);
}

function saveProject(project: Project) {
  db.prepare(
    'INSERT INTO projects VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, directory=excluded.directory, layout=excluded.layout',
  ).run(project.id, project.name, project.directory, JSON.stringify(project.layout));
  db.prepare('DELETE FROM panels WHERE project_id=?').run(project.id);
  const insert = db.prepare('INSERT INTO panels VALUES (?,?,?,?)');
  project.residentPanels.forEach((panel, position) => insert.run(panel.id, project.id, panel.type, position));
}

function saveActiveProject(projectId: string | null) {
  db.prepare(
    'INSERT INTO workspace (id, active_project) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET active_project=excluded.active_project',
  ).run(projectId);
}

function appendDispatchRecord(record: DispatchRecord) {
  const { forge, host, id: repositoryId, path } = record.repository;
  db.prepare('INSERT INTO dispatches_with_skill VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
    record.projectId,
    forge,
    host,
    repositoryId,
    path,
    record.issue,
    record.dispatchedAt,
    record.panelType,
    record.skill,
    record.text,
    record.sessionId,
  );
}

function deleteProject(projectId: string, nextActiveProjectId: string | null) {
  runInTransaction(() => {
    db.prepare('DELETE FROM panels WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM dispatches_with_skill WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM bound_repositories WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM projects WHERE id=?').run(projectId);
    saveActiveProject(nextActiveProjectId);
  });
}

function readStoredContent(): StoredContent {
  const workspace = db.prepare('SELECT active_project FROM workspace WHERE id=1').get();
  const projects = db.prepare('SELECT * FROM projects ORDER BY rowid').all().map(readProject);
  const activeProject = z
    .string()
    .nullable()
    .safeParse(workspace?.active_project ?? null);
  if (!activeProject.success)
    throw new Error(encodeMessage('workspaceDataInvalid', { file, field: 'workspace.active_project' }));
  return {
    projects,
    bindings: readBindings(projects),
    dispatches: readDispatchRecords(),
    navigation: readSidebar(Sidebar.navigation),
    forgeSidebar: readSidebar(Sidebar.forgeSidebar),
    activeProjectId: activeProject.data,
  };
}

function performStorageRequest(request: StorageRequest): StoredContent | void {
  switch (request.operation) {
    case 'load':
      return readStoredContent();
    case 'save':
      return runInTransaction(() => saveProject(request.project));
    case 'bind':
      return saveRepositoryBinding(request.projectId, request.repository);
    case 'unbind':
      db.prepare('DELETE FROM bound_repositories WHERE project_id=?').run(request.projectId);
      return;
    case 'dispatch':
      return appendDispatchRecord(request.record);
    case 'delete':
      return deleteProject(request.projectId, request.nextActiveProjectId);
    case 'active':
      return saveActiveProject(request.projectId);
    case 'sidebar':
      db.prepare(sidebarStorage[request.sidebar].write).run(JSON.stringify(request.preferences));
      return;
    case 'close':
      return db.close();
    default:
      throw new Error(encodeMessage('storageOperationUnknown'));
  }
}

const port = parentPort;
if (!port) throw new Error("The storage worker runs only as the Project Store's worker thread");
const reply = (message: StorageReply) => port.postMessage(message);
port.on('message', (received: unknown) => {
  const sent = storageMessageSchema.safeParse(received);
  if (!sent.success) {
    const unread = storageMessageIdSchema.safeParse(received);
    if (unread.success) reply({ kind: 'error', id: unread.data.id, message: encodeMessage('storageRequestInvalid') });
    return;
  }
  const { id, request } = sent.data;
  try {
    reply({ kind: 'result', id, result: performStorageRequest(request) });
  } catch (error) {
    reply({ kind: 'error', id, message: toErrorMessage(error) });
  }
});
