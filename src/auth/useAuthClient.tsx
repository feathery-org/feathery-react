import { useContext } from 'react';
import { AuthContext } from './LoginForm';

/**
 * React hook that returns the client of your login provider, the Firebase JS SDK.
 *
 * @returns The auth client, or `null` outside a logged-in {@link LoginForm}.
 *
 * @remarks
 * Only works in components rendered as `children` of {@link LoginForm}, which
 * render once the user is logged in.
 *
 * @example
 * ```tsx
 * import { useAuthClient } from '@feathery/react';
 *
 * function LogoutButton() {
 *   const client = useAuthClient(); // Firebase client here
 *   return <button onClick={() => client?.auth().signOut()}>Log out</button>;
 * }
 * ```
 *
 * @category Login
 */
const useAuthClient = () => useContext(AuthContext);

export default useAuthClient;
