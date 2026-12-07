import { useCallback, useEffect, useState } from 'react';
import type { VoiceModelProgress } from '../../electron/voice-runtime-installer';

export function useVoiceModelInstall() {
  const [progress, setProgress] = useState<VoiceModelProgress>({ phase: 'idle' });
  const [installed, setInstalled] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => window.piDesktop?.onLocalVoiceInstallProgress?.((next) => {
    setProgress(next);
    if (next.phase === 'complete') setInstalled(true);
  }), []);

  const install = useCallback(async () => {
    setPending(true);
    setError('');
    try {
      const result = await window.piDesktop?.installLocalVoiceModel();
      if (result?.ok) setInstalled(true);
      else if (!result?.cancelled) setError(result?.error || '暂时无法安装离线模型。');
      return Boolean(result?.ok);
    } catch {
      setError('暂时无法安装离线模型。');
      return false;
    } finally {
      setPending(false);
    }
  }, []);

  const label = progress.phase === 'download' ? `准备模型包… ${progress.percent}%`
    : progress.phase === 'install' ? '正在安装…' : pending ? '正在准备安装…' : '安装离线模型';
  return { installed, busy: pending || progress.phase === 'download' || progress.phase === 'install', error, install, label };
}
