import React, { useEffect, useState } from 'react';
import { Folder, FolderPlus, X } from 'lucide-react';

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (
    folderPath: string,
    customName?: string,
    createSubfolder?: boolean
  ) => Promise<void>;
  onNotify: (msg: string) => void;
}

function getBaseName(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

function sanitizeFolderSegment(name: string): string {
  return name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
}

function joinPreviewPath(parent: string, child: string): string {
  const sep = parent.includes('\\') && !parent.includes('/') ? '\\' : parent.includes('\\') ? '\\' : '/';
  const cleanedParent = parent.replace(/[\\/]+$/, '');
  return `${cleanedParent}${sep}${child}`;
}

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  open,
  onClose,
  onCreate,
  onNotify,
}) => {
  const [projectName, setProjectName] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [createSubfolder, setCreateSubfolder] = useState(false);
  const [userTouchedSubfolder, setUserTouchedSubfolder] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setProjectName('');
      setFolderPath('');
      setCreateSubfolder(false);
      setUserTouchedSubfolder(false);
      setDragOver(false);
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const safeSubfolderName = sanitizeFolderSegment(projectName);
  const selectedBaseName = folderPath ? getBaseName(folderPath) : '';
  const nameDiffersFromFolder = Boolean(
    folderPath &&
      safeSubfolderName &&
      safeSubfolderName.toLowerCase() !== selectedBaseName.toLowerCase()
  );

  // Auto-enable creating a matching subfolder when project name differs from selected parent folder
  useEffect(() => {
    if (userTouchedSubfolder) return;
    setCreateSubfolder(nameDiffersFromFolder);
  }, [nameDiffersFromFolder, userTouchedSubfolder]);

  if (!open) return null;

  const effectiveCreateSubfolder = Boolean(createSubfolder && nameDiffersFromFolder);
  const resolvedPreviewPath =
    folderPath && effectiveCreateSubfolder
      ? joinPreviewPath(folderPath, safeSubfolderName)
      : folderPath;

  const applyPickedFolder = (picked: string) => {
    setFolderPath(picked);
    if (!projectName.trim()) {
      setProjectName(getBaseName(picked));
    }
  };

  const handlePickFolder = async () => {
    const picked = await window.piDesktop?.pickProjectFolder();
    if (picked) {
      applyPickedFolder(picked);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    const paths = files
      .map((f) => window.piDesktop?.getPathForFile(f) || '')
      .filter(Boolean);
    if (paths.length === 0) return;
    const res = await window.piDesktop?.resolveDroppedFolders(paths);
    if (res && res.folders.length > 0) {
      applyPickedFolder(res.folders[0]);
    } else {
      onNotify('请拖入文件夹，而不是单个文件');
    }
  };

  const handleSubmit = async () => {
    if (!folderPath || submitting) return;
    setSubmitting(true);
    try {
      await onCreate(
        folderPath,
        projectName.trim() || undefined,
        effectiveCreateSubfolder
      );
      onClose();
    } catch (err: any) {
      onNotify(`创建项目失败：${err?.message || '无法创建目标目录'}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="codex-modal-backdrop" onClick={onClose}>
      <div className="codex-create-project-modal" onClick={(e) => e.stopPropagation()}>
        <div className="codex-modal-head">
          <h2 className="codex-modal-title">创建项目</h2>
          <button type="button" className="icon-btn-sm" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="codex-project-name-box">
          <span className="codex-project-name-icon">
            <Folder size={15} strokeWidth={1.75} color="#374151" />
          </span>
          <input
            autoFocus
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && folderPath) handleSubmit();
            }}
            placeholder="项目名称"
          />
        </div>

        <div className="codex-modal-field-label">项目目录</div>

        <div
          className={`codex-folder-dropzone ${dragOver ? 'drag-over' : ''} ${folderPath ? 'has-folder' : 'is-empty'}`}
          role={!folderPath ? 'button' : undefined}
          tabIndex={!folderPath ? 0 : undefined}
          onClick={!folderPath ? handlePickFolder : undefined}
          onKeyDown={
            !folderPath
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void handlePickFolder();
                  }
                }
              : undefined
          }
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOver(false);
          }}
          onDrop={handleDrop}
        >
          {folderPath ? (
            <div className="codex-selected-folder-box">
              <div className="codex-selected-folder-info">
                <Folder size={16} color="#2563eb" style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div className="codex-selected-folder-name">{selectedBaseName}</div>
                  <div className="codex-selected-folder-path">{folderPath}</div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="codex-soft-pill-btn"
                  onClick={handlePickFolder}
                >
                  更换
                </button>
                <button
                  type="button"
                  className="icon-btn-sm"
                  onClick={() => {
                    setFolderPath('');
                    setUserTouchedSubfolder(false);
                  }}
                  title="移除文件夹"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          ) : (
            <div className="codex-dropzone-empty">
              <div className="codex-dropzone-icon">
                <FolderPlus size={17} strokeWidth={1.75} />
              </div>
              <div className="codex-dropzone-primary">点击选择目录，或拖入文件夹</div>
              <div className="codex-dropzone-hint">支持选择现有项目文件夹，或在目录下自动新建</div>
            </div>
          )}
        </div>

        {folderPath && (
          <div className="codex-subfolder-panel">
            {nameDiffersFromFolder && (
              <label className="codex-subfolder-toggle">
                <input
                  type="checkbox"
                  checked={createSubfolder}
                  onChange={(e) => {
                    setUserTouchedSubfolder(true);
                    setCreateSubfolder(e.target.checked);
                  }}
                />
                <span>
                  在所选目录下自动新建同名文件夹 <code>{safeSubfolderName}</code>
                </span>
              </label>
            )}
            <div className="codex-resolved-path-row" title={resolvedPreviewPath}>
              <span className="codex-resolved-path-label">实际路径：</span>
              <span className="codex-resolved-path-value">{resolvedPreviewPath}</span>
              {effectiveCreateSubfolder && (
                <span className="codex-resolved-path-badge">将自动创建</span>
              )}
            </div>
          </div>
        )}

        <div className="codex-modal-footer">
          <button type="button" className="codex-modal-cancel-btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="codex-modal-primary-btn"
            disabled={!folderPath || submitting}
            onClick={handleSubmit}
          >
            创建项目
          </button>
        </div>
      </div>
    </div>
  );
};
