import { Platform } from 'react-native';
import { apiFetch } from './api';

const endpoint='/api/v1/notifications/channels/push/';
export function supportsWebPush() {
  return Platform.OS === 'web' && typeof window !== 'undefined' && window.isSecureContext &&
    'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}
export async function webPushEnabled() {
  if(!supportsWebPush())return false;
  const registration=await navigator.serviceWorker.getRegistration('/');
  const subscription=await registration?.pushManager.getSubscription();
  if(!subscription)return false;
  return (await apiFetch<{enabled:boolean}>(endpoint+"status/",{method:"POST",body:JSON.stringify({endpoint:subscription.endpoint})})).enabled===true;
}
export async function enableWebPush(publicKey:string) {
  if(!supportsWebPush())throw new Error('Install the web app on a supported device to use push notifications.');
  if(await Notification.requestPermission()!=='granted')throw new Error('Allow notifications for ThatCampus in your device settings.');
  const registration=await navigator.serviceWorker.register('/notification-worker.js',{scope:'/'});
  const ready=registration.active?registration:await navigator.serviceWorker.ready;
  const padding='='.repeat((4-publicKey.length%4)%4);
  const key=Uint8Array.from(atob((publicKey+padding).replaceAll('-','+').replaceAll('_','/')),char=>char.charCodeAt(0));
  const subscription=await ready.pushManager.getSubscription()??await ready.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  const value=subscription.toJSON();
  try{
    const result=await apiFetch<{enabled:boolean}>(endpoint,{method:'POST',body:JSON.stringify({endpoint:value.endpoint,keys:value.keys})});
    if(!result.enabled)throw new Error('Device delivery could not be confirmed.');
  }catch(cause){await subscription.unsubscribe();throw cause;}
}
export async function disableWebPush() {
  if(!supportsWebPush())return;
  const registration=await navigator.serviceWorker.getRegistration('/');
  const subscription=await registration?.pushManager.getSubscription();
  if(!subscription)return;
  const address=subscription.endpoint;
  await subscription.unsubscribe();
  await apiFetch(endpoint,{method:'DELETE',body:JSON.stringify({endpoint:address})});
}
