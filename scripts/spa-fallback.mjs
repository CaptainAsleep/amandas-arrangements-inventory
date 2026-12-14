// GitHub Pages has no SPA rewrite. Serving index.html as 404.html makes deep
// links like /totes/T-042 load the app instead of GitHub's 404 page.
import { copyFileSync } from 'node:fs';
copyFileSync('dist/index.html', 'dist/404.html');
console.log('dist/404.html written');
