import React from 'react';
import { Lexer, type Token, type Tokens } from 'marked';

function renderTokens(tokens: Token[]): React.ReactNode {
  return tokens.map((token, index) => {
    if (token.type === 'strong') {
      return <strong key={index}>{renderTokens((token as Tokens.Strong).tokens)}</strong>;
    }
    // Logs stay plain text except for bold; never render model-supplied HTML.
    return token.raw;
  });
}

export function ThoughtText({ text }: { text: string }) {
  return /\*\*|__/.test(text) ? <>{renderTokens(Lexer.lexInline(text))}</> : <>{text}</>;
}
