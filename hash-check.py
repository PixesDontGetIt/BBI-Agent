import hashlib
import os

log_file = os.path.join(os.environ.get("DATA_DIR", ".data"), "event-log.csv")
f = open(log_file)
t = f.readlines()
f.close()
norm_t = [i[:-1].split(',') for i in t]
def isOk(nt):
    for i in range(2, len(nt)):
        if nt[i][-1]!=hashlib.sha256((",".join(nt[i][:-1])).encode("utf-8")).hexdigest():
            return False
    return True
        
print(isOk(norm_t))
