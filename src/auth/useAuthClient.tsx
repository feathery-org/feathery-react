import { useContext } from 'react';
import { AuthContext } from './LoginForm';

/** @internal */
const useAuthClient = () => useContext(AuthContext);

export default useAuthClient;
