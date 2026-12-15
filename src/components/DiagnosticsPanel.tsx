import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Copy, Download, RefreshCw } from 'lucide-react';
import { readCliDetection } from '../cli-detection';

type Report = NonNullable<Awaited<ReturnType<NonNullable<Window['piDesktop']>['getDiagnosticsReport']>>>;
type Action = 'refresh' | 'check' | 'copy' | 'export' | 'feedback';

export function DiagnosticsPanel() {
  const [report, setReport] = useState<Report | null>(null);
  const [pending, setPending] = useState<Action | null>('refresh');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  const loadReport = async () => {
    const next = await window.piDesktop?.getDiagnosticsReport?.();
    if (!next) throw new Error('无法读取诊断报告，请重试。');
    return next;
  };

  useEffect(() => {
    let active = true;
    void loadReport().then((next) => {
      if (active) setReport(next);
    }).catch((error: Error) => {
      if (active) { setFailed(true); setMessage(error.message); }
    }).finally(() => {
      if (active) setPending(null);
    });
    return () => { active = false; };
  }, []);

  const run = async (action: Action) => {
    if (pending) return;
    setPending(action);
    setMessage('');
    setFailed(false);
    try {
      switch (action) {
        case 'refresh':
          setReport(await loadReport());
          break;
        case 'check':
          try {
            await readCliDetection();
            setMessage('CLI 检测完成，结果已记录。');
          } finally {
            setReport(await loadReport());
          }
          break;
        case 'copy':
          if (report) {
            await navigator.clipboard.writeText(report.text);
            setMessage('报告已复制，可以私下发给维护者。');
          }
          break;
        case 'export':
          if (await window.piDesktop?.exportDiagnosticsReport()) setMessage('诊断日志已导出。');
          break;
        case 'feedback':
          if (await window.piDesktop?.openDiagnosticsFeedback()) setMessage('报告已复制，请在 GitHub 粘贴并提交。');
          break;
      }
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : '操作失败，请重试。');
    } finally {
      setPending(null);
    }
  };

  const isBusy = pending !== null;
  const hasEvents = Boolean(report?.count);
  return (
    <>
      <h1 className="codex-settings-h1">诊断日志</h1>
      <p className="codex-settings-sub">记录 CLI 检测、连接、应用更新和离线模型安装状态。日志在本机保留 7 天，最多 250 条。</p>
      <div className="codex-settings-section">
        <div className="codex-setting-row diagnostics-heading">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">报告预览{hasEvents ? ` · ${report!.count} 条记录` : ''}</div>
            <div className="codex-setting-desc">报告仅包含版本、状态、耗时和错误分类。</div>
          </div>
          <div className="codex-setting-control diagnostics-controls">
            <button type="button" className="btn" disabled={isBusy} onClick={() => void run('refresh')}>
              <RefreshCw size={14} className={pending === 'refresh' ? 'spin' : ''} /> 刷新
            </button>
            <button type="button" className="btn" disabled={isBusy} onClick={() => void run('check')}>
              {pending === 'check' ? '检测中…' : '运行 CLI 检测'}
            </button>
          </div>
        </div>
        {hasEvents ? <pre className="diagnostics-report" aria-label="诊断报告" tabIndex={0}>{report?.text}</pre>
          : <p className="codex-setting-desc diagnostics-empty">
              {pending === 'refresh' ? '正在读取日志…' : '暂无记录。可以在这里运行一次 CLI 检测。'}
            </p>}
        {report && !report.persisted && <p className="codex-setting-desc" role="status">本机日志保存失败，当前报告仍可复制和导出。</p>}
      </div>
      <div className="codex-settings-section">
        <div className="codex-setting-row diagnostics-heading">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">分享报告</div>
            <div className="codex-setting-desc">可通过熟悉的方式私发日志，也可在 GitHub 公开反馈。</div>
          </div>
          <div className="codex-setting-control diagnostics-controls">
            <button type="button" className="btn" disabled={isBusy || !hasEvents} onClick={() => void run('copy')}>
              <Copy size={14} /> 复制
            </button>
            <button type="button" className="btn" disabled={isBusy || !hasEvents} onClick={() => void run('export')}>
              <Download size={14} /> 导出日志
            </button>
            <button type="button" className="btn" disabled={isBusy || !hasEvents} onClick={() => void run('feedback')}>
              <ArrowUpRight size={14} /> 在 GitHub 反馈
            </button>
          </div>
        </div>
        {message && <p className="codex-setting-desc" role={failed ? 'alert' : 'status'}>{message}</p>}
      </div>
    </>
  );
}
