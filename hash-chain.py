import hashlib
import os

log_file = os.path.join(os.environ.get("DATA_DIR", ".data"), "event-log.csv")
f = open(log_file)
t = f.readlines()
f.close()

f = open(log_file, mode="w")
if len(t)==2:
    t[-1] = t[-1][:-1] + ", ," + hashlib.sha256((t[-1][:-2] + ", ").encode("utf-8")).hexdigest()+"\n"
else:
    prev_el = t[-2][:-1].split(",")
    t[-1] = t[-1][:-1]+","+prev_el[-1]+","+hashlib.sha256((t[-1][:-1]+","+prev_el[-1]).encode("utf-8")).hexdigest()+"\n"

f.writelines(t)
f.close()
