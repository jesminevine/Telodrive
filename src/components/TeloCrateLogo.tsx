import React from 'react';

const LOGO_SRC =
  '/assets/aistudio/Gemini_Generated_Image_add0de5bc7b05849-Photoroom_77b73fba.png';

interface TeloCrateLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TeloCrateLogoProps['size']>, string> = {
  xs: 'w-5 h-5',
  sm: 'w-8 h-8',
  md: 'w-9 h-9',
  lg: 'w-12 h-12',
};

export const TeloCrateLogo: React.FC<TeloCrateLogoProps> = ({ size = 'sm', className = '' }) => (
  <span
    className={`inline-flex items-center justify-center overflow-hidden shrink-0 ${SIZE_CLASSES[size]} ${className}`}
  >
    <img
      src={LOGO_SRC}
      alt="TeloDrive logo"
      referrerPolicy="no-referrer"
      className="w-full h-full object-contain scale-[1.1]"
    />
  </span>
);
