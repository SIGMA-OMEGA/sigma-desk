import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { DeliverableFileItem } from '../file-deliverables';
import { FileTypeGlyph, useFileContextMenu } from './FileContextMenu';

interface DeliverableFileCardProps {
  item: DeliverableFileItem;
}

export const DeliverableFileCard: React.FC<DeliverableFileCardProps> = ({ item }) => {
  const fileMenu = useFileContextMenu();

  return (
    <div
      className="deliverable-file-card"
      role="group"
      aria-label={`${item.fileName} (${item.typeLabel})`}
      onMouseEnter={(e) => fileMenu?.showPathTooltip(e.currentTarget, item.filePath)}
      onMouseLeave={(e) => fileMenu?.hidePathTooltip(e.currentTarget)}
      onContextMenu={(e) => {
        fileMenu?.openFileMenu(e, { filePath: item.filePath, fileName: item.fileName });
      }}
    >
      <button
        type="button"
        className="deliverable-file-main"
        onClick={() => {
          fileMenu?.hidePathTooltip();
          void window.piDesktop?.openInExplorer(item.filePath);
        }}
      >
        <span className="deliverable-file-icon-tile" aria-hidden="true">
          <FileTypeGlyph kind={item.kind} size={21} />
        </span>
        <span className="deliverable-file-meta">
          <span className="deliverable-file-name">{item.fileName}</span>
          <span className="deliverable-file-type">{item.typeLabel}</span>
        </span>
      </button>

      <button
        type="button"
        className="deliverable-file-open-btn"
        aria-label={`打开 ${item.fileName} 的操作菜单`}
        aria-haspopup="menu"
        onClick={(e) => {
          fileMenu?.openFileMenu(
            e,
            { filePath: item.filePath, fileName: item.fileName },
            { anchorEl: e.currentTarget, alignRight: true }
          );
        }}
      >
        <span>打开</span>
        <ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" />
      </button>
    </div>
  );
};
