import { useContext } from 'react';
import { OfflineContext } from '../context/OfflineContext.jsx';

export default function useOffline() {
  const ctx = useContext(OfflineContext);
  return ctx ? ctx.isOffline : typeof navigator !== 'undefined' ? !navigator.onLine : false;
}
