import { describe, expect, it } from 'vitest';
import { hostPermissionCommand } from './host-permission';

describe('hostPermissionCommand', () => {
  it('names the id of the app that is given, or the one of Tunelle', () => {
    expect(hostPermissionCommand('org.example.App')).toBe('flatpak override --user --talk-name=org.freedesktop.Flatpak org.example.App');
    expect(hostPermissionCommand(undefined)).toBe('flatpak override --user --talk-name=org.freedesktop.Flatpak io.github.koeroesi86.Tunelle');
  });
});
