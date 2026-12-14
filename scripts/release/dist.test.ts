import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';

const { build } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

// scripts/release/dist.js passes the architecture of the runner: a fixed one in the target made the Windows ARM runner build x64 as well, and
// a combined installer without an architecture in its name that ended up in the release
describe('packaging targets', () => {
  it.each(['win', 'mac', 'linux'])('leaves the architecture of %s to the runner', (platform) => {
    expect(JSON.stringify(build[platform].target)).not.toContain('"arch"');
  });
});

// electron-builder gives x64 10.0.14316.0 (a preview build that MSIX does not run on) and arm64 10.0.16299.0 (Windows 10 1709, the first
// that installs MSIX): one version for both, so the Store lists the same systems for each package. The Store refuses an msix, msixbundle or
// msixupload (the bundle of store.yml) that targets 10.0.17134.0 or lower, so it is Windows 10 1809, the first above that
describe('Store package', () => {
  it('names the same lowest Windows version for every architecture, one the Store takes for an msixbundle', () => {
    expect(build.appx.minVersion).toBe('10.0.17763.0');
  });
});

// appimage.github.io checks the desktop file of the AppImage with desktop-file-validate, which wants a main category (AudioVideo) next to Audio,
// and the metainfo of the Flatpak travels in the AppImage, where the catalogues and tools like Gear Lever read it: its appdata.xml name is the one
// appdir-lint.sh looks for, and the lint then validates the tree, so the desktop file the metainfo names is there too
describe('AppImage', () => {
  it('lists a main category next to the registered ones', () => {
    expect(build.linux.category.split(';')).toEqual(expect.arrayContaining(['AudioVideo', 'Audio']));
  });

  it('carries the metainfo of the Flatpak and the desktop file it names', () => {
    expect(build.linux.extraFiles).toEqual([
      { from: `packaging/flatpak/${build.appId}.metainfo.xml`, to: `usr/share/metainfo/${build.appId}.appdata.xml` },
      { from: `packaging/appimage/${build.appId}.desktop`, to: `usr/share/applications/${build.appId}.desktop` },
    ]);
  });
});

// the ffmpeg of #302 travels outside the asar archive, as a program that is run, with the notice and license text that the LGPL asks for
describe('ffmpeg', () => {
  it('copies the build, its notice and the license into the ffmpeg folder of the resources', () => {
    expect(build.extraResources).toEqual([
      { from: '.cache/ffmpeg/install/bin', to: 'ffmpeg', filter: ['ffmpeg', 'ffmpeg.exe', 'ffprobe', 'ffprobe.exe'] },
      { from: 'packaging/ffmpeg', to: 'ffmpeg' },
      { from: 'native/engine/target/release', to: 'engine', filter: ['tunelle-engine', 'tunelle-engine.exe', 'THIRD-PARTY-LICENSES.txt'] },
    ]);
  });

  it.each(['mac', 'win'])('copies the media controls and the licenses of their crates into the package of %s only', (platform) => {
    expect(build[platform].extraResources).toEqual([
      { from: 'native/media-controls/target/release', to: 'media-controls', filter: ['media-controls.node', 'THIRD-PARTY-LICENSES.txt'] },
    ]);
    expect(build.linux.extraResources).toBeUndefined();
  });

  it('has the notice name the pinned source and the license file is the LGPL', () => {
    const source = JSON.parse(readFileSync(new URL('../ffmpeg/ffmpeg-source.json', import.meta.url), 'utf8'));
    const notice = readFileSync(new URL('../../packaging/ffmpeg/NOTICE.txt', import.meta.url), 'utf8');
    const license = readFileSync(new URL('../../packaging/ffmpeg/COPYING.LGPLv2.1', import.meta.url), 'utf8');

    expect(notice).toContain(`Version: ${source.version}`);
    expect(notice).toContain(source.url);
    expect(notice).toContain(source.sha256);
    expect(license).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
  });
});
