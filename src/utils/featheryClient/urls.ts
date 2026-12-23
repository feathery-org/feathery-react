import {
  getApiUrl,
  getCdnUrl,
  getS3Url,
  getStaticUrl,
  setEnvironment,
  setLocalBackendUrl,
  setRequestHeaderProvider,
  URL_ENUM
} from '@feathery/client-utils';
import { linkHeadersForUrl } from '../accessLinkRequest';

setEnvironment('production');
try {
  setEnvironment((process.env.BACKEND_ENV || 'production') as URL_ENUM);
} catch (e) {}

setRequestHeaderProvider(linkHeadersForUrl);

export let API_URL = getApiUrl();
export let CDN_URL = getCdnUrl();
export let STATIC_URL = getStaticUrl();
export let S3_URL = getS3Url();

const refreshApiUrls = () => {
  API_URL = getApiUrl();
  CDN_URL = getCdnUrl();
  STATIC_URL = getStaticUrl();
  S3_URL = getS3Url();
};

export const updateRegionApiUrls = (region: string) => {
  const environmentMap: Record<string, URL_ENUM> = {
    au: 'productionAU',
    ca: 'productionCA',
    eu: 'productionEU',
    jp: 'productionJP'
  };
  if (!environmentMap[region]) return;

  setEnvironment(environmentMap[region]);
  refreshApiUrls();
};

export const updateLocalBackendUrl = (url?: string | null) => {
  setLocalBackendUrl(url);
  refreshApiUrls();
};
