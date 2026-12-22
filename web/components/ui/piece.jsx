import { motion } from 'motion/react';
import './piece.css';

const snap = { type: 'spring', stiffness: 480, damping: 32 };

// A choice you click into place. Pieces with the same `id` fly between two `PieceTray`s inside one LayoutGroup.
export const Piece = ({ id, placed, children, ...props }) => <motion.button type="button" layoutId={`piece-${id}`} transition={snap} className="piece" aria-pressed={placed} {...props}><span>{children}</span></motion.button>;

export const PieceTray = ({ label, joined = false, children }) => <div className="piece-tray" role="group" aria-label={label} data-joined={joined || undefined}>{children}</div>;
