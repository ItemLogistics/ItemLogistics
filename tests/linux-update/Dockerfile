# The image of one distribution for the container tests (docs/linux-tests.md): the README's packages, systemd as
# PID 1, and the tools the scenarios read with. run.sh builds it as il-ctest-<distro>; the tests then run without
# network. Nothing of the product is in the image: each scenario copies the packages in.
ARG BASE
FROM ${BASE}
ARG BASE
ARG PACKAGES
ENV container=docker DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends ${PACKAGES} \
      systemd systemd-sysv dbus ca-certificates openssl sqlite3 procps util-linux \
 && apt-get clean && rm -rf /var/lib/apt/lists/* \
 && systemctl mask getty.target console-getty.service systemd-firstboot.service systemd-resolved.service \
      systemd-networkd.service systemd-timesyncd.service apt-daily.timer apt-daily-upgrade.timer \
 && printf '%s\n' "$BASE" >/etc/il-ctest-base
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
