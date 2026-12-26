import { Fragment, type ReactElement } from 'react';
import type { clipDetailSvg } from '../../../shared/clipDetail';

/** Brightness alone, fully opaque, which also stops the blur from fading out at the picture's edge. */
const BRIGHTNESS = '0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1';

/** Definition and sharpness for the preview: the same sum the export makes, held around mid grey because a filter step cannot go below zero. */
export function ClipDetailFilter({ detail }: { readonly detail: NonNullable<ReturnType<typeof clipDetailSvg>> }): ReactElement {
  return <filter id={detail.id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
    <feColorMatrix in="SourceGraphic" type="matrix" values={BRIGHTNESS} result="sharp" />
    {detail.layers.map(({ sigma, gain }, index) => <Fragment key={index}>
      <feGaussianBlur in="SourceGraphic" stdDeviation={sigma} />
      <feColorMatrix type="matrix" values={BRIGHTNESS} result={`soft-${index}`} />
      <feComposite in="sharp" in2={`soft-${index}`} operator="arithmetic" k1={0} k2={0.5} k3={-0.5} k4={0.5} result={`detail-${index}`} />
      <feComposite in={index === 0 ? 'SourceGraphic' : `sum-${index - 1}`} in2={`detail-${index}`} operator="arithmetic" k1={0} k2={1} k3={2 * gain} k4={-gain} result={`sum-${index}`} />
    </Fragment>)}
  </filter>;
}
