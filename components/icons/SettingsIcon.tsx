
import React from 'react';
import type { SVGProps } from 'react';

const SettingsIcon: React.FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" {...props}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-1.007 1.11-.962a8.97 8.97 0 0 1 5.71 5.71c.046.55-.422 1.02-1.047.962-.598-.057-1.043-.492-1.11-.962a6.002 6.002 0 0 0-4.434-4.434c-.47-.067-.905.422-.962 1.047.057.598.492 1.043.962 1.11Zm-2.31 3.559a8.973 8.973 0 0 1 5.71-5.71m-5.71 5.71a8.973 8.973 0 0 0 5.71 5.71m-5.71-5.71-1.295 5.176a.5.5 0 0 0 .644.644l5.176-1.295m-5.71 5.71a8.973 8.973 0 0 1 5.71 5.71M4.932 7.252a8.973 8.973 0 0 1 5.71-5.71" />
  </svg>
);

export default SettingsIcon;
