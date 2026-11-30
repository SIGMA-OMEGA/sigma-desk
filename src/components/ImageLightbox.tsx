import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import { copyImage, downloadImage, dragImage, type LightboxImageItem } from '../image-actions';
import { useImageContextMenu } from './ImageContextMenu';

interface ImageLightboxProps {
  images: LightboxImageItem[];
  initialIndex: number;
  onClose: () => void;
}

const ZOOM_STEPS = [25, 40, 50, 75, 100, 125, 150, 200, 300];

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  images,
  initialIndex,
  onClose,
}) => {
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, images.length - 1))
  );
  // zoom === null means auto-fit completely inside viewport without cropping
  const [zoom, setZoom] = useState<number | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [fitPercent, setFitPercent] = useState<number>(100);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [openMenuOpen, setOpenMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const openImageMenu = useImageContextMenu();

  const current = images[index];

  const computeFitPercent = useCallback((w: number, h: number) => {
    if (!w || !h) return 100;
    const availW = Math.max(240, window.innerWidth - 110);
    const availH = Math.max(200, window.innerHeight - 135);
    const ratio = Math.min(1, availW / w, availH / h);
    return Math.max(10, Math.round(ratio * 100));
  }, []);

  useEffect(() => {
    setZoom(null);
    setNaturalSize(null);
    setZoomMenuOpen(false);
    setOpenMenuOpen(false);
  }, [index]);

  useEffect(() => {
    if (!naturalSize) return;
    const recalc = () => setFitPercent(computeFitPercent(naturalSize.w, naturalSize.h));
    recalc();
    window.addEventListener('resize', recalc);
    return () => window.removeEventListener('resize', recalc);
  }, [naturalSize, computeFitPercent]);

  const effectiveZoom = zoom ?? fitPercent;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        e.preventDefault();
        setIndex((i) => (i - 1 + images.length) % images.length);
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        e.preventDefault();
        setIndex((i) => (i + 1) % images.length);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(300, (z ?? fitPercent) + 20));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(15, (z ?? fitPercent) - 20));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [images.length, onClose, fitPercent]);

  if (!current) return null;

  const handleCopyImage = async () => {
    try {
      await copyImage(current);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore if clipboard image write is unsupported
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 15 : -15;
    setZoom((z) => Math.min(300, Math.max(15, (z ?? fitPercent) + delta)));
  };

  const renderedStyle: React.CSSProperties =
    zoom === null || !naturalSize
      ? {
          maxWidth: 'calc(100vw - 110px)',
          maxHeight: 'calc(100vh - 135px)',
          width: 'auto',
          height: 'auto',
        }
      : {
          width: `${Math.max(40, Math.round((naturalSize.w * zoom) / 100))}px`,
          height: `${Math.max(40, Math.round((naturalSize.h * zoom) / 100))}px`,
          maxWidth: 'none',
          maxHeight: 'none',
        };

  return createPortal(
    <div
      className="image-lightbox-overlay"
      onClick={() => {
        setZoomMenuOpen(false);
        setOpenMenuOpen(false);
        onClose();
      }}
      onWheel={handleWheel}
      role="dialog"
      aria-modal="true"
    >
      {/* Top Floating Bar (Frosted Light Style matching reference) */}
      <div className="image-lightbox-topbar" onClick={(e) => e.stopPropagation()}>
        <div className="image-lightbox-pill">
          <ImageIcon size={14} strokeWidth={1.85} />
          <span style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {current.alt || '图像'}
          </span>
          {naturalSize && (
            <span className="image-lightbox-counter">
              {naturalSize.w} × {naturalSize.h}
            </span>
          )}
          {images.length > 1 && (
            <span className="image-lightbox-counter">
              {index + 1} / {images.length}
            </span>
          )}
        </div>

        <div className="image-lightbox-controls">
          <div className="image-lightbox-zoom-wrap">
            <div className="image-lightbox-pill-group">
              <button
                type="button"
                className="image-lightbox-icon-btn"
                onClick={() => setZoom((z) => Math.max(15, (z ?? fitPercent) - 15))}
                title="缩小 (-)"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="image-lightbox-zoom-label"
                onClick={() => {
                  setOpenMenuOpen(false);
                  setZoomMenuOpen((v) => !v);
                }}
                title="点击选择缩放比例"
              >
                <span>{effectiveZoom}%</span>
                <ChevronDown size={11} style={{ marginLeft: 2, opacity: 0.7 }} />
              </button>
              <button
                type="button"
                className="image-lightbox-icon-btn"
                onClick={() => setZoom((z) => Math.min(300, (z ?? fitPercent) + 15))}
                title="放大 (+)"
              >
                <Plus size={13} />
              </button>
            </div>

            {zoomMenuOpen && (
              <div className="image-lightbox-zoom-menu">
                <button
                  type="button"
                  className={`image-lightbox-zoom-option ${zoom === null ? 'active' : ''}`}
                  onClick={() => {
                    setZoom(null);
                    setZoomMenuOpen(false);
                  }}
                >
                  <span>适应窗口 ({fitPercent}%)</span>
                  {zoom === null && <Check size={12} color="#2563eb" />}
                </button>
                {ZOOM_STEPS.map((step) => (
                  <button
                    key={step}
                    type="button"
                    className={`image-lightbox-zoom-option ${zoom === step ? 'active' : ''}`}
                    onClick={() => {
                      setZoom(step);
                      setZoomMenuOpen(false);
                    }}
                  >
                    <span>{step}%</span>
                    {zoom === step && <Check size={12} color="#2563eb" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {current.filePath && (
            <div className="image-lightbox-zoom-wrap">
              <button
                type="button"
                className="image-lightbox-pill image-lightbox-open-btn"
                onClick={() => {
                  setZoomMenuOpen(false);
                  setOpenMenuOpen((v) => !v);
                }}
                title="使用系统应用打开或在文件夹中定位"
              >
                <FolderOpen size={13.5} strokeWidth={1.85} color="#d97706" />
                <span>打开</span>
                <ChevronDown size={11} style={{ opacity: 0.7 }} />
              </button>
              {openMenuOpen && (
                <div className="image-lightbox-zoom-menu" style={{ minWidth: 164 }}>
                  <button
                    type="button"
                    className="image-lightbox-zoom-option"
                    onClick={() => {
                      setOpenMenuOpen(false);
                      void window.piDesktop?.openInExplorer(current.filePath!);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, whiteSpace: 'nowrap' }}>
                      <ExternalLink size={13} style={{ flexShrink: 0 }} />
                      系统默认查看器
                    </span>
                  </button>
                  <button
                    type="button"
                    className="image-lightbox-zoom-option"
                    onClick={() => {
                      setOpenMenuOpen(false);
                      void window.piDesktop?.showInFolder(current.filePath!);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, whiteSpace: 'nowrap' }}>
                      <FolderOpen size={13} style={{ flexShrink: 0 }} />
                      打开所在文件夹
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="image-lightbox-circle-btn"
            onClick={handleCopyImage}
            title="复制图片"
          >
            {copied ? <Check size={14} color="#16a34a" /> : <Copy size={14} strokeWidth={1.8} />}
          </button>

          <button
            type="button"
            className="image-lightbox-circle-btn"
            onClick={() => void downloadImage(current, `image-${index + 1}`).catch(console.warn)}
            title="下载图片"
          >
            <Download size={14} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            className="image-lightbox-circle-btn image-lightbox-close-btn"
            onClick={onClose}
            title="关闭 (Esc)"
            aria-label="关闭图片预览"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* Left / Right Navigation Arrows */}
      {images.length > 1 && (
        <>
          <button
            type="button"
            className="image-lightbox-nav left"
            onClick={(e) => {
              e.stopPropagation();
              setIndex((i) => (i - 1 + images.length) % images.length);
            }}
            title="上一张 (←)"
          >
            <ChevronLeft size={18} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className="image-lightbox-nav right"
            onClick={(e) => {
              e.stopPropagation();
              setIndex((i) => (i + 1) % images.length);
            }}
            title="下一张 (→)"
          >
            <ChevronRight size={18} strokeWidth={1.9} />
          </button>
        </>
      )}

      {/* Center Image Stage (always fits entire image cleanly when zoom === null) */}
      <div className="image-lightbox-stage">
        <img
          src={current.src}
          alt={current.alt || 'image preview'}
          className="image-lightbox-img"
          style={renderedStyle}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) {
              setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setZoom((z) => (z === null ? 100 : null));
          }}
          onContextMenu={(event) => openImageMenu?.(event, current, onClose)}
          onDragStart={(event) => dragImage(event, current)}
          draggable
        />
      </div>
    </div>,
    document.body
  );
};
