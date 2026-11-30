let diagramId = 0;
let renderer: Promise<typeof import('mermaid').default> | undefined;

export function mountMermaidDiagrams(root: HTMLElement): () => void {
  const blocks = root.querySelectorAll<HTMLElement>('pre > code.language-mermaid');
  if (!blocks.length) return () => {};

  let disposed = false;
  const mounted: Array<{ figure: HTMLElement; pre: HTMLElement; url: string }> = [];
  renderer ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      suppressErrorRendering: true,
      theme: 'neutral',
    });
    return mermaid;
  });

  void renderer.then(async (mermaid) => {
    for (const block of blocks) {
      if (disposed) break;
      const pre = block.parentElement;
      const source = block.textContent?.trim();
      if (!pre || !source || source.length > 12_000 || /^---\s*\n/.test(source) || source.includes('%%{')) continue;

      try {
        const { svg } = await mermaid.render(`sigma-mermaid-${++diagramId}`, source);
        if (disposed || !root.contains(pre)) break;
        // SVG loaded as an image has no script execution or interactive document access.
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        const figure = document.createElement('figure');
        figure.className = 'md-mermaid';
        const image = document.createElement('img');
        image.src = url;
        image.alt = 'Mermaid 图表';
        const detail = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = '查看图表源码';
        detail.append(summary, pre.cloneNode(true));
        figure.append(image, detail);
        mounted.push({ figure, pre, url });
        pre.after(figure);
        pre.hidden = true;
        image.addEventListener('error', () => {
          figure.remove();
          pre.hidden = false;
        }, { once: true });
      } catch {
        // Keep the original code block available when the diagram cannot render.
      }
    }
  }).catch(() => {});

  return () => {
    disposed = true;
    for (const { figure, pre, url } of mounted) {
      figure.remove();
      pre.hidden = false;
      URL.revokeObjectURL(url);
    }
  };
}
