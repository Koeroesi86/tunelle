import { existsSync, readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { mimeTypeEntry } from '../../electron/constants/audio-mime-types';
import { supportedFormats, unassociatedFormats } from '../../electron/utils/is-supported';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const { build, license, homepage } = JSON.parse(read('package.json'));
const en = JSON.parse(read('shared/locales/en.json'));
const hu = JSON.parse(read('shared/locales/hu.json'));
const metainfo = read(`packaging/flatpak/${build.appId}.metainfo.xml`);
const desktop = read(`packaging/flatpak/${build.appId}.desktop`);
const desktopValue = (key: string) =>
  desktop
    .split('\n')
    .find((line) => line.startsWith(`${key}=`))
    ?.slice(key.length + 1);
const pagesUrl = `https://${homepage.split('/')[3].toLowerCase()}.github.io/${homepage.split('/')[4]}/`;

// Flathub takes the app from these files (see packaging/flatpak/), so they have to stay in step with the app they describe
describe('the desktop entry of the Flatpak', () => {
  it('starts the executable of the package under the window class the app opens with', () => {
    expect(desktopValue('Exec')).toContain(build.linux.executableName);
    expect(desktopValue('StartupWMClass')).toBe(build.productName);
  });

  it('opens the audio files it is offered for, and is offered for the types of the app', () => {
    expect(desktopValue('Exec')).toBe(`${build.linux.executableName} %U`);
    expect(desktopValue('MimeType')).toBe(mimeTypeEntry);
    expect(read(`packaging/appimage/${build.appId}.desktop`)).toContain(`\nMimeType=${mimeTypeEntry}\n`);
  });

  it('names the icon after the app id, which the icons of the package are installed under', () => {
    expect(desktopValue('Icon')).toBe(build.appId);
  });

  it('describes the app in the languages of the app', () => {
    expect(desktopValue('Comment')).toBe(en['app.description']);
    expect(desktopValue('Comment[hu]')).toBe(hu['app.description']);
  });
});

describe('the metainfo of the Flatpak', () => {
  it('has the app id of the package and the desktop entry that belongs to it', () => {
    expect(metainfo).toContain(`<id>${build.appId}</id>`);
    expect(metainfo).toContain(`<launchable type="desktop-id">${build.appId}.desktop</launchable>`);
  });

  it('states the licence of the package', () => {
    expect(metainfo).toContain(`<project_license>${license}</project_license>`);
  });

  it('points to the website of the project', () => {
    expect(metainfo).toContain(`<url type="homepage">${pagesUrl}</url>`);
    expect(metainfo).toContain(`<url type="vcs-browser">${homepage}</url>`);
  });

  it('offers a donation link for the Donate button of the software centres', () => {
    expect(metainfo).toContain('<url type="donation">https://github.com/sponsors/Koeroesi86</url>');
  });

  it('shows screenshots that the website publishes', () => {
    const images = [...metainfo.matchAll(/<image [^>]*>([^<]+)<\/image>/g)].map(([, url]) => url);

    expect(images.length).toBeGreaterThan(0);
    images.forEach((url) => {
      expect(url.startsWith(`${pagesUrl}screenshots/`)).toBe(true);
      expect(existsSync(new URL(`../../site/${url.slice(pagesUrl.length)}`, import.meta.url))).toBe(true);
    });
  });

  // an element without a Hungarian twin shows in English in a Hungarian software centre
  it('translates the summary, the description and the captions into Hungarian', () => {
    const count = (pattern: RegExp) => [...metainfo.matchAll(pattern)].length;

    expect(count(/<summary>/g)).toBe(count(/<summary xml:lang="hu">/g));
    expect(count(/<p>/g)).toBe(count(/<p xml:lang="hu">/g));
    expect(count(/<li>/g)).toBe(count(/<li xml:lang="hu">/g));
    expect(count(/<caption>/g)).toBe(count(/<caption xml:lang="hu">/g));
  });

  // without it in /app/share/metainfo the repository has no AppStream data and the software centre shows no icon, screenshots or description
  it('is copied into the Flatpak bundle', () => {
    expect(build.flatpak.files).toContainEqual([`packaging/flatpak/${build.appId}.metainfo.xml`, `/share/metainfo/${build.appId}.metainfo.xml`]);
  });

  // GNOME Software marks an app of the branch master as coming from a development repository and shows it as a beta
  it('is built on the stable branch of Flatpak', () => {
    expect(build.flatpak.branch).toBe('stable');
  });

  it('has a release', () => {
    expect(metainfo).toMatch(/<release version="\d+\.\d+\.\d+" date="\d{4}-\d{2}-\d{2}"/);
  });
});

describe('the file types of the installers', () => {
  it('are the formats the player plays, but the ones that need a decoder of the user', () => {
    expect(build.fileAssociations.flatMap(({ ext }: { ext: string[] }) => ext)).toEqual(supportedFormats.filter((ext) => !unassociatedFormats.includes(ext)));
  });
});
