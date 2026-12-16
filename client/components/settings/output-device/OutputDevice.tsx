import { useEffect } from 'react';
import { useTranslation } from '../../../i18n';
import { isExclusive, resolveOutputId } from '../../../audio/output-device';
import type { OutputDevice as Device } from '../../../audio/output-device';
import style from './OutputDevice.scss';

interface OutputDeviceProps {
  /** The device picked in the settings, undefined follows the system default */
  device?: Device;
  /** The output devices that are there */
  devices: Device[];
  setDevice: (device: Device | undefined) => void;
  /** Asks for the list again, where nothing tells that a device was plugged in */
  refresh?: () => void;
}

const refreshEvery = 2000;

/** Where the sound goes: the system default or one of the output devices, such as a DAC, headphones or speakers */
const OutputDevice = ({ device, devices, setDevice, refresh }: OutputDeviceProps) => {
  const { t } = useTranslation();
  const selected = resolveOutputId(device, devices);
  const otherHint = devices.some(({ id }) => isExclusive(id)) ? 'outputDevice.exclusiveAvailable' : 'outputDevice.hint';
  const deviceHint = isExclusive(selected) ? 'outputDevice.exclusiveHint' : otherHint;
  const missingHint = isExclusive(device?.id ?? '') ? 'outputDevice.exclusiveMissing' : 'outputDevice.missing';
  const nameOf = (label: string, index: number) => label || t('outputDevice.unnamed', { number: index + 1 });

  useEffect(() => {
    if (!refresh) return undefined;

    refresh();
    const timer = setInterval(refresh, refreshEvery);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <section className={style.outputDevice}>
      <div className={style.sectionTitle}>{t('outputDevice.title')}</div>
      <select
        className={style.select}
        aria-label={t('outputDevice.title')}
        value={selected}
        onChange={(event) => setDevice(devices.find(({ id }) => id === event.target.value))}
      >
        <option value="">{t('outputDevice.system')}</option>
        {devices.map(({ id, label }, index) => (
          <option key={id} value={id}>
            {isExclusive(id) ? t('outputDevice.exclusive', { name: nameOf(label, index) }) : nameOf(label, index)}
          </option>
        ))}
      </select>
      <div className={style.description}>{t(device && !selected ? missingHint : deviceHint)}</div>
    </section>
  );
};

export default OutputDevice;
