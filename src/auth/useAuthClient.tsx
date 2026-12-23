import { useContext } from 'react';
import { AuthContext } from './authState';

const useAuthClient = () => useContext(AuthContext);

export default useAuthClient;
