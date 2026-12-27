import type { ReactElement } from 'react';

/**
 * A name whose number at the end stays in view. Edits made from one template
 * differ only there, and a narrow list cuts names off at that side.
 */
export function NumberedName({ name }: { readonly name: string }): ReactElement {
  const [, words, number] = /^(.*\S)(\s+\d+)$/su.exec(name) ?? [];
  if (!words) return <span className="numbered-name"><span className="numbered-name__words">{name}</span></span>;
  return <span className="numbered-name"><span className="numbered-name__words">{words}</span><span className="numbered-name__number">{number}</span></span>;
}
