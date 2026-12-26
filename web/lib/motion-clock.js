// Steps of 1/60 s only redraw together when they share a start; apart, five of them would redraw a 360 Hz screen 300 times a second.
export function shareMotionClock(root = document) {
  root.addEventListener('animationstart', ({ target }) => {
    for (const animation of target.getAnimations({ subtree: true })) if (animation.effect.getTiming().iterations === Infinity && animation.startTime !== 0) animation.startTime = 0;
  });
}
