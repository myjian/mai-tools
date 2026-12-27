import {memo} from 'react';

import {sanitizeImageDataUrl} from '../../common/dom-net-security';

interface SongImgProps {
  imgSrc?: string;
}

export const SongImg = memo(({imgSrc}: SongImgProps) => {
  const safeImgSrc = sanitizeImageDataUrl(imgSrc);
  return (
    <div className="songImgContainer">
      {safeImgSrc ? (
        <img className="songImg" src={safeImgSrc} alt="" />
      ) : (
        <div className="songImg songImgPlaceholder" />
      )}
      <div className="songImgReflecContainer">{getReflecElement(safeImgSrc)}</div>
    </div>
  );
});

function getReflecElement(imgSrc?: string | null) {
  if (imgSrc) {
    const style = {backgroundImage: `url("${imgSrc}")`};
    return <div className="songImgReflec" style={style}></div>;
  }
  return <div className="songImgPlaceholder songImgReflecPlaceholder" />;
}
