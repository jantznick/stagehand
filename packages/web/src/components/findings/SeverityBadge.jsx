import React from 'react';
import { SEVERITIES } from '../../lib/register';

const SeverityBadge = ({ severity }) => {
  const { label, style } = SEVERITIES[severity] || SEVERITIES.UNKNOWN;
  return <span className={`inline-block px-2 py-0.5 text-xs font-semibold rounded-full border whitespace-nowrap ${style}`}>{label}</span>;
};

export default SeverityBadge;
