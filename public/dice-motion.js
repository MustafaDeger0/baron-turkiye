(() => {
  'use strict';
  const arc = (t) => Math.sin(Math.PI * t);
  const profiles = {
    dalga: (t) => [0.28 * Math.sin(4 * Math.PI * t) * arc(t), 0.75 * arc(t), 0.28 * arc(t), 1.1],
    yorunge: (t) => [0.52 * Math.sin(2 * Math.PI * t) * arc(t), 0.90 * arc(t), 0.52 * Math.cos(2 * Math.PI * t) * arc(t), 1.35],
    sivrama: (t) => [0.12 * arc(t), 1.55 * arc(t), 0, 0.95],
    kayma: (t) => [-0.85 * Math.sin(2 * Math.PI * t) * arc(t), 0.19 * arc(t), 0.43 * arc(t), 0.66],
    suzulus: (t) => [0.31 * arc(t), 1.10 * Math.pow(arc(t), 0.65), -0.23 * arc(t), 0.49],
    agir: (t) => [-0.15 * arc(t), t < 0.65 ? 0.98 * arc(t / 0.65) : 0.15 * arc((t - 0.65) / 0.35), 0, 0.82],
    sekme: (t) => [0.25 * arc(t), 1.42 * Math.abs(arc(2 * t)) * (1 - t), 0.14 * arc(t), 1.18],
    salinim: (t) => [0.52 * Math.sin(3 * Math.PI * t) * arc(t), 0.75 * arc(t), -0.29 * arc(t), 0.88],
    ikili: (t, k) => {
      const delay = k * 0.22;
      const progress = Math.max(0, (t - delay) / (1 - delay));
      return [0.16 * arc(progress), arc(progress), 0.24 * arc(progress), 1.06, progress];
    },
    sarmal: (t) => [0.42 * Math.sin(5 * Math.PI * t) * arc(t), 1.35 * arc(t), 0.25 * Math.cos(5 * Math.PI * t) * arc(t), 1.65],
  };
  window.BaronDiceMotion = (motion, t, k) => {
    const [x, y, z, spin, progress = t] = profiles[motion]?.(t, k) ||
      [0, Math.abs(Math.sin(t * Math.PI * 2.2)) * 2 * (1 - t), 0, 1, t];
    const side = k ? 1 : -1;
    return { x: side * x, y, z: side * z, spin, progress };
  };
})();
