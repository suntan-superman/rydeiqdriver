import { useEffect, useState } from "react";

export function ownWorkspace(call, auth, role) {
  let refreshedUser;
  return async (data) => {
    const user = auth.currentUser;
    const send = async () => (await call({ ...data, role })).data;
    try {
      return await send();
    } catch (error) {
      if (
        !(
          error.code === "functions/unauthenticated" ||
          (error.code === "functions/permission-denied" && data.op === "load")
        ) ||
        !user ||
        auth.currentUser !== user ||
        refreshedUser === user
      )
        throw error;
      refreshedUser = user;
      await user.getIdToken(true);
      if (auth.currentUser !== user) throw error;
      return send();
    }
  };
}

export function usePersonalRecords(service, section, uid, revision) {
  const [state, set] = useState({ rows: [], loading: true, error: "" });
  useEffect(() => {
    let active = true;
    set({ rows: [], loading: true, error: "" });
    service
      .personal(section)
      .then((rows) => {
        if (active) set({ rows, loading: false, error: "" });
      })
      .catch((error) => {
        if (active) set({ rows: [], loading: false, error: error.message });
      });
    return () => {
      active = false;
    };
  }, [service, section, uid, revision]);
  return state;
}
