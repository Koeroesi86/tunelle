import style from './LoadingIndicator.scss';

/** A spinner and what is waited for, which is read out when it appears */
const LoadingIndicator = ({ label }: { label: string }) => (
  <div className={style.loadingIndicator} role="status">
    <span className={style.spinner} aria-hidden="true" />
    {label}
  </div>
);

export default LoadingIndicator;
