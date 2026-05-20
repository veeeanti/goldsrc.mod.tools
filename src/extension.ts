import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as cp from 'child_process';

class TitlesProvider {
  private cache: Map<string, string> = new Map();
  private cachePath: string | null = null;

  private async findTitleFile(workspaceFolder: string | undefined, label: string): Promise<string | null> {
    if (!workspaceFolder) return null;

    if (label.startsWith('GameUI_')) {
      const paths = [
        path.join(workspaceFolder, 'resource', 'gameui_english.txt'),
        path.join(workspaceFolder, 'valve', 'resource', 'gameui_english.txt')
      ];
      for (const p of paths) {
        if (fs.existsSync(p)) return p;
      }
    } else if (label.startsWith('Valve_') || label.startsWith('Spec_') || label.startsWith('OBS_')) {
      const paths = [
        path.join(workspaceFolder, 'resource', 'valve_english.txt'),
        path.join(workspaceFolder, 'valve', 'resource', 'valve_english.txt')
      ];
      for (const p of paths) {
        if (fs.existsSync(p)) return p;
      }
    } else {
      const paths = [
        path.join(workspaceFolder, 'titles.txt'),
        path.join(workspaceFolder, 'resource', 'titles.txt'),
        path.join(workspaceFolder, 'valve', 'titles.txt')
      ];
      for (const p of paths) {
        if (fs.existsSync(p)) return p;
      }
    }

    const config = vscode.workspace.getConfiguration('goldsrc');
    const hlPath: string = config.get('halfLifePath') || '';
    if (!hlPath) return null;

    if (label.startsWith('GameUI_')) {
      const fullPath = path.join(hlPath, 'valve', 'resource', 'gameui_english.txt');
      if (fs.existsSync(fullPath)) return fullPath;
    } else if (label.startsWith('Valve_') || label.startsWith('Spec_') || label.startsWith('OBS_')) {
      const fullPath = path.join(hlPath, 'valve', 'resource', 'valve_english.txt');
      if (fs.existsSync(fullPath)) return fullPath;
    } else {
      const fullPath = path.join(hlPath, 'valve', 'titles.txt');
      if (fs.existsSync(fullPath)) return fullPath;
    }

    return null;
  }

  async loadTitles(workspaceFolder: string | undefined): Promise<void> {
    this.cache.clear();
    this.cachePath = null;
  }

  async loadTitleForLabel(workspaceFolder: string | undefined, label: string): Promise<string | null> {
    const filePath = await this.findTitleFile(workspaceFolder, label);
    if (!filePath) return null;

    this.cachePath = filePath;
    const isTokens = label.includes('_') && (label.startsWith('GameUI_') || label.startsWith('Valve_') || label.startsWith('Spec_') || label.startsWith('OBS_'));

    try {
      const content = fs.readFileSync(filePath, 'utf8');
      if (isTokens) {
        this.parseTokensFormat(content);
      } else {
        this.parseTitlesFormat(content);
      }
    } catch {
      return null;
    }

    return this.cache.get(label) || null;
  }

  private parseTitlesFormat(content: string): void {
    const lines = content.split('\n');
    let currentLabel: string | null = null;
    let currentText: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.length === 0) continue;

      const labelMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\{$/);
      if (labelMatch) {
        if (currentLabel && currentText.length > 0) {
          this.cache.set(currentLabel, currentText.join(' ').replace(/\s+/g, ' ').trim());
        }
        currentLabel = labelMatch[1];
        currentText = [];
        continue;
      }

      if (trimmed === '}') {
        if (currentLabel && currentText.length > 0) {
          this.cache.set(currentLabel, currentText.join(' ').replace(/\s+/g, ' ').trim());
        }
        currentLabel = null;
        currentText = [];
        continue;
      }

      if (currentLabel) {
        const lineText = trimmed.replace(/"/g, '');
        if (lineText) currentText.push(lineText);
      }
    }

    if (currentLabel && currentText.length > 0) {
      this.cache.set(currentLabel, currentText.join(' ').replace(/\s+/g, ' ').trim());
    }
  }

  private parseTokensFormat(content: string): void {
    const tokenRegex = /"([^"]+)"\s+"([^"]*)"/g;
    let match;
    while ((match = tokenRegex.exec(content)) !== null) {
      const key = match[1];
      const value = match[2].replace(/\\n/g, '\n').replace(/\\"/g, '"');
      this.cache.set(key, value);
    }
  }

  getTitle(label: string): string | undefined {
    return this.cache.get(label);
  }

  getCachePath(): string | null {
    return this.cachePath;
  }
}

const titlesProvider = new TitlesProvider();

export function activate(context: vscode.ExtensionContext) {
  const commands = [
    vscode.commands.registerCommand('goldsrc.createPak', createPak),
    vscode.commands.registerCommand('goldsrc.extractWad', extractWad),
    vscode.commands.registerCommand('goldsrc.packWad', packWad),
    vscode.commands.registerCommand('goldsrc.validateLiblist', validateLiblist),
    vscode.commands.registerCommand('goldsrc.createMod', createMod),
    vscode.commands.registerCommand('goldsrc.openHammer', openHammer),
    vscode.commands.registerCommand('goldsrc.runMap', runMap)
  ];

  const treeProvider = new PakWadTreeProvider();
  const treeView = vscode.window.createTreeView('goldsrcPakExplorer', { 
    treeDataProvider: treeProvider,
    showCollapseAll: true
  });

  const hoverProvider = vscode.languages.registerHoverProvider('res', {
    async provideHover(document, position, token) {
      const line = document.lineAt(position);
      const text = line.text;
      const labelMatch = text.match(/#([A-Za-z_][A-Za-z0-9_]*(?:_[A-Za-z0-9_]+)*)/);
      if (!labelMatch) return;

      const label = labelMatch[1];
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

      const title = await titlesProvider.loadTitleForLabel(workspaceFolder, label);
      if (title) {
        const markdown = new vscode.MarkdownString(`**Title:** ${title}\n\nSource: \`${titlesProvider.getCachePath()}\``);
        return new vscode.Hover(markdown);
      }

      const markdown = new vscode.MarkdownString(`**Label:** #${label}\n\n_No title found in loaded token files_`);
      return new vscode.Hover(markdown);
    }
  });

  context.subscriptions.push(...commands, treeView, hoverProvider);
}

// ============================================================================
// MOD TEMPLATE
// ============================================================================

async function createMod() {
  const modName = await vscode.window.showInputBox({
    prompt: 'Enter mod name (lowercase, no spaces)',
    validateInput: (v) => /^[a-z][a-z0-9_-]*$/.test(v) ? null : 'Use lowercase letters, numbers, underscores'
  });
  
  if (!modName) return;

  const folder = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: 'Select Half-Life directory'
  });
  
  if (!folder) return;

  const hlPath = folder[0].fsPath;
  const modPath = path.join(hlPath, 'cstrike'); // Use cstrike as template base

  try {
    // Create basic mod structure
    const structure = [
      modName,
      `${modName}/dlls`,
      `${modName}/models`,
      `${modName}/maps`,
      `${modName}/sound`,
      `${modName}/sprites`
    ];

    for (const dir of structure) {
      fs.mkdirSync(path.join(hlPath, dir), { recursive: true });
    }

    // Create liblist.gam
    const liblistContent = `game "GoldSrc Mod: ${modName}"
start "menu"
version "1.0"
dlls "hl.dll"
gamedll "dlls/${modName}.dll"
trainmap "train"
mpentity "info_player_deathmatch"
`;
    fs.writeFileSync(path.join(hlPath, modName, 'liblist.gam'), liblistContent);

    // Create default config
    const configContent = `// ${modName} configuration
sv_hostname "${modName} Server"
sv_password ""
mp_timelimit 20
mp_fraglimit 0
mp_footsteps 1
`;
    fs.writeFileSync(path.join(hlPath, modName, 'server.cfg'), configContent);

    // Create default res file for precaching
    const resContent = `// ${modName} resource file
// Precache models
// Precache sounds
// Precache sprites
`;
    fs.writeFileSync(path.join(hlPath, modName, `${modName}.res`), resContent);

    vscode.window.showInformationMessage(`Mod '${modName}' created successfully!`);
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to create mod: ${err}`);
  }
}

// ============================================================================
// HAMMER INTEGRATION
// ============================================================================

async function openHammer() {
  const config = vscode.workspace.getConfiguration('goldsrc');
  const hlPath: string = config.get('halfLifePath') || '';

  if (!hlPath || !fs.existsSync(hlPath)) {
    vscode.window.showErrorMessage('Please set goldsrc.halfLifePath in settings');
    return;
  }

  const hammerPath = path.join(hlPath, 'bin', 'hammer.exe');
  if (!fs.existsSync(hammerPath)) {
    vscode.window.showErrorMessage('Hammer.exe not found. Please verify Half-Life path.');
    return;
  }

  try {
    cp.spawn(hammerPath, [], { cwd: hlPath });
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to launch Hammer: ${err}`);
  }
}

async function runMap() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showErrorMessage('No file open');
    return;
  }

  const filePath = editor.document.fileName;
  if (!filePath.endsWith('.map')) {
    vscode.window.showErrorMessage('Current file is not a .map file');
    return;
  }

  const config = vscode.workspace.getConfiguration('goldsrc');
  const hlPath: string = config.get('halfLifePath') || '';

  if (!hlPath) {
    vscode.window.showErrorMessage('Please set goldsrc.halfLifePath in settings');
    return;
  }

  const mapName = path.basename(filePath, '.map');
  const hlExe = path.join(hlPath, 'hl.exe');
  
  try {
    cp.spawn(hlExe, [`-game`, 'cstrike', `+map`, mapName], { cwd: hlPath });
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to run map: ${err}`);
  }
}

// ============================================================================
// TREE PROVIDER
// ============================================================================

class PakWadTreeProvider implements vscode.TreeDataProvider<TreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  refresh(): void { this._onDidChangeTreeData.fire(); }

  getTreeItem(element: TreeItem): vscode.TreeItem { return element; }

  getChildren(element?: TreeItem): TreeItem[] {
    if (!element) return this.getWorkspaceFiles();
    if (element.contextValue === 'pak') return this.getPakContents(element.filePath!);
    if (element.contextValue === 'wad') return this.getWadContents(element.filePath!);
    return [];
  }

  private getWorkspaceFiles(): TreeItem[] {
    const items: TreeItem[] = [];
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders) {
      return [new TreeItem('No workspace open', vscode.TreeItemCollapsibleState.None)];
    }
    for (const folder of workspaceFolders) { this.findFiles(folder.uri.fsPath, items); }
    return items;
  }

  private findFiles(dir: string, items: TreeItem[], depth = 0): void {
    if (depth > 3) return;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) { this.findFiles(fullPath, items, depth + 1); }
        else if (entry.isFile()) {
          if (entry.name.endsWith('.pak')) { items.push(new TreeItem(entry.name, vscode.TreeItemCollapsibleState.Collapsed, 'pak', fullPath)); }
          else if (entry.name.endsWith('.wad')) { items.push(new TreeItem(entry.name, vscode.TreeItemCollapsibleState.Collapsed, 'wad', fullPath)); }
        }
      }
    } catch {}
  }

  private getPakContents(pakPath: string): TreeItem[] {
    try {
      const data = fs.readFileSync(pakPath);
      if (data.readInt32LE(0) !== 0x50414B30) return [];
      const numEntries = data.readInt32LE(8) / 64;
      const items: TreeItem[] = [];
      for (let i = 0; i < numEntries; i++) {
        const entryOffset = data.readInt32LE(4) + i * 64;
        const name = data.toString('ascii', entryOffset, entryOffset + 56).replace(/\0/g, '').trim();
        const length = data.readInt32LE(entryOffset + 60);
        items.push(new TreeItem(`${name} (${length} bytes)`, vscode.TreeItemCollapsibleState.None));
      }
      return items;
    } catch { return []; }
  }

  private getWadContents(wadPath: string): TreeItem[] {
    try {
      const data = fs.readFileSync(wadPath);
      if (data.readInt32LE(0) !== 0x33444157) return [];
      const numLumps = data.readInt32LE(4);
      const items: TreeItem[] = [];
      for (let i = 0; i < numLumps; i++) {
        const entryOffset = data.readInt32LE(8) + i * 32;
        const name = data.toString('ascii', entryOffset + 16, entryOffset + 32).replace(/\0/g, '').trim();
        const size = data.readInt32LE(entryOffset + 8);
        items.push(new TreeItem(`${name} (${size} bytes)`, vscode.TreeItemCollapsibleState.None));
      }
      return items;
    } catch { return []; }
  }
}

class TreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly contextValue?: string,
    public readonly filePath?: string
  ) { super(label, collapsibleState); }
}

// ============================================================================
// PAK FUNCTIONS
// ============================================================================

async function createPak(uri?: vscode.Uri) {
  const folder = uri?.fsPath || await selectFolder();
  if (!folder) return;

  const output = await vscode.window.showSaveDialog({
    saveLabel: 'Save PAK',
    filters: { 'PAK files': ['pak'] }
  });

  if (!output) return;

  try {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: 'Creating PAK...',
      cancellable: false
    }, async (progress) => {
      const buffer = await createPakFile(folder, progress);
      fs.writeFileSync(output.fsPath, buffer);
    });

    vscode.window.showInformationMessage(`PAK created: ${output.fsPath}`);
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to create PAK: ${err}`);
  }
}

async function createPakFile(folder: string, progress: vscode.Progress<{ increment?: number; message?: string }>): Promise<Buffer> {
  const files: { name: string; data: Buffer }[] = [];
  const walk = (dir: string, base: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(fullPath, base); }
      else {
        const relPath = path.relative(base, fullPath).replace(/\\/g, '/');
        files.push({ name: relPath, data: fs.readFileSync(fullPath) });
      }
    }
  };
  walk(folder, folder);
  files.sort((a, b) => a.name.localeCompare(b.name));
  
  const headerOffset = 12;
  let currentOffset = headerOffset + files.length * 64;
  const entries: { name: string; offset: number; length: number }[] = [];
  for (const file of files) {
    entries.push({ name: file.name, offset: currentOffset, length: file.data.length });
    currentOffset += file.data.length;
  }
  
  const parts: Buffer[] = [];
  const headerBuf = Buffer.alloc(12);
  headerBuf.writeInt32LE(0x50414B30, 0);
  headerBuf.writeInt32LE(headerOffset, 4);
  headerBuf.writeInt32LE(files.length * 64, 8);
  parts.push(headerBuf);
  
  for (const entry of entries) {
    const entryBuf = Buffer.alloc(64);
    entryBuf.write(entry.name, 0, 56, 'ascii');
    entryBuf.writeInt32LE(entry.offset, 56);
    entryBuf.writeInt32LE(entry.length, 60);
    parts.push(entryBuf);
  }
  
  for (const [i, file] of files.entries()) {
    parts.push(file.data);
    progress.report({ increment: (i + 1) / files.length * 100, message: `Packing ${file.name}` });
  }
  
  return Buffer.concat(parts);
}

// ============================================================================
// WAD FUNCTIONS
// ============================================================================

async function extractWad(uri?: vscode.Uri) {
  const file = uri?.fsPath || await selectFile();
  if (!file) return;

  const outputFolder = await selectFolder();
  if (!outputFolder) return;

  try {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: 'Extracting WAD...',
      cancellable: false
    }, async (progress) => {
      await extractWadFile(file, outputFolder!, progress);
    });

    vscode.window.showInformationMessage(`WAD extracted to: ${outputFolder}`);
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to extract WAD: ${err}`);
  }
}

async function extractWadFile(wadPath: string, outputFolder: string, progress: vscode.Progress<{ increment?: number; message?: string }>): Promise<void> {
  const data = fs.readFileSync(wadPath);
  const numLumps = data.readInt32LE(4);
  const infotableOffset = data.readInt32LE(8);
  
  if (data.readInt32LE(0) !== 0x33444157) { throw new Error('Not a valid WAD3 file'); }
  
  for (let i = 0; i < numLumps; i++) {
    const entryOffset = infotableOffset + i * 32;
    const name = data.toString('ascii', entryOffset + 16, entryOffset + 32).replace(/\0/g, '').trim();
    const lumpOffset = data.readInt32LE(entryOffset);
    const lumpSize = data.readInt32LE(entryOffset + 8);
    const lumpData = data.slice(lumpOffset, lumpOffset + lumpSize);
    
    const outPath = path.join(outputFolder, name);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, lumpData);
    progress.report({ increment: (i + 1) / numLumps * 100, message: `Extracting ${name}` });
  }
}

async function packWad(uri?: vscode.Uri) {
  const folder = uri?.fsPath || await selectFolder();
  if (!folder) return;

  const output = await vscode.window.showSaveDialog({
    saveLabel: 'Save WAD',
    filters: { 'WAD files': ['wad'] }
  });

  if (!output) return;

  try {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: 'Creating WAD...',
      cancellable: false
    }, async (progress) => {
      const buffer = await createWadFile(folder, progress);
      fs.writeFileSync(output.fsPath, buffer);
    });

    vscode.window.showInformationMessage(`WAD created: ${output.fsPath}`);
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to create WAD: ${err}`);
  }
}

async function createWadFile(folder: string, progress: vscode.Progress<{ increment?: number; message?: string }>): Promise<Buffer> {
  const files: { name: string; data: Buffer }[] = [];
  const walk = (dir: string, base: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(fullPath, base); }
      else {
        const relPath = path.relative(base, fullPath).replace(/\\/g, '/');
        files.push({ name: relPath, data: fs.readFileSync(fullPath) });
      }
    }
  };
  walk(folder, folder);
  files.sort((a, b) => a.name.localeCompare(b.name));
  
  const headerSize = 12;
  const lumpInfoSize = 32;
  let currentOffset = headerSize + files.length * lumpInfoSize;
  const entries: { offset: number; size: number; name: string }[] = [];
  for (const file of files) {
    entries.push({ offset: currentOffset, size: file.data.length, name: file.name });
    currentOffset += file.data.length;
  }
  
  const parts: Buffer[] = [];
  const headerBuf = Buffer.alloc(headerSize);
  headerBuf.writeInt32LE(0x33444157, 0);
  headerBuf.writeInt32LE(files.length, 4);
  headerBuf.writeInt32LE(headerSize, 8);
  parts.push(headerBuf);
  
  for (const entry of entries) {
    const entryBuf = Buffer.alloc(lumpInfoSize);
    entryBuf.writeInt32LE(entry.offset, 0);
    entryBuf.writeInt32LE(entry.size, 4);
    entryBuf.writeInt32LE(entry.size, 8);
    entryBuf.writeInt8(0x40, 12);
    entryBuf.writeInt8(0, 13);
    entryBuf.write(entry.name, 16, 16, 'ascii');
    parts.push(entryBuf);
  }
  
  for (const [i, file] of files.entries()) {
    parts.push(file.data);
    progress.report({ increment: (i + 1) / files.length * 100, message: `Packing ${file.name}` });
  }
  
  return Buffer.concat(parts);
}

// ============================================================================
// VALIDATION
// ============================================================================

async function validateLiblist(uri?: vscode.Uri) {
  const file = uri?.fsPath || await selectFile();
  if (!file) return;

  try {
    const content = fs.readFileSync(file, 'utf8');
    const errors = validateGamContent(content);
    
    if (errors.length === 0) { vscode.window.showInformationMessage('liblist.gam is valid!'); }
    else {
      const output = vscode.window.createOutputChannel('GoldSrc Validation');
      output.clear();
      output.appendLine('liblist.gam validation errors:');
      for (const error of errors) { output.appendLine(`  - ${error}`); }
      output.show(true);
    }
  } catch (err) {
    vscode.window.showErrorMessage(`Failed to validate: ${err}`);
  }
}

function validateGamContent(content: string): string[] {
  const errors: string[] = [];
  const config: { [key: string]: string } = {};
  const required = ['game', 'start', 'version'];
  
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed === '' || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\\s*=\\s*(.+)$/);
    if (match) { config[match[1]] = match[2].trim().replace(/^["']|["']$/g, ''); }
  }
  
  for (const key of required) { if (!(key in config)) { errors.push(`Missing required field: ${key}`); } }
  if (config.version && isNaN(Number(config.version))) { errors.push(`Version must be a number`); }
  
  return errors;
}

// ============================================================================
// UTILITIES
// ============================================================================

async function selectFolder(): Promise<string | undefined> {
  const uri = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: 'Select'
  });
  return uri?.[0]?.fsPath;
}

async function selectFile(): Promise<string | undefined> {
  const uri = await vscode.window.showOpenDialog({
    canSelectFolders: false,
    canSelectFiles: true,
    canSelectMany: false,
    openLabel: 'Select'
  });
  return uri?.[0]?.fsPath;
}

export function deactivate() {}