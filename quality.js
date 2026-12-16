export function measurePixels(grey, width, height) {
  let total = 0, whites = 0, edges = 0, squared = 0, count = 0;
  for (let i = 0; i < grey.length; i++) {
    total += grey[i];
    if (grey[i] > 247) whites++;
  }
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const edge = grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width] - 4 * grey[i];
      edges += edge;
      squared += edge * edge;
      count++;
    }
  }
  return { brightness: total / grey.length, whiteFraction: whites / grey.length,
    sharpness: count ? squared / count - (edges / count) ** 2 : 0 };
}

export function photoIssues(width, height, metrics) {
  const issues = [];
  if (Math.min(width, height) < 360) issues.push('too_small');
  if (metrics.brightness < 48) issues.push('too_dark');
  else if (metrics.brightness > 222 || metrics.whiteFraction > 0.6) issues.push('overexposed');
  else if (metrics.sharpness < 65) issues.push('blurry');
  return issues;
}
