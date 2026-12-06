/** The command that lets a Flatpak run host programs; the user gives the permission, nothing is added to the manifest. See docs/app/custom-ffmpeg-flatpak.md */
export const hostPermissionCommand = (appId = 'io.github.koeroesi86.Tunelle') => `flatpak override --user --talk-name=org.freedesktop.Flatpak ${appId}`;
