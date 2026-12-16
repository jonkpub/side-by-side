#!/usr/bin/env python3
"""One local Wayland window to one dedicated, pre-authorized output pipe.

No listener, saved credentials, sound, desktop input or filesystem recording.
Use --synthetic to exercise the same JPEG and message pipeline without a display.
"""
import argparse
import base64
import json
import os
import secrets
import signal
import stat
import sys
import time

PORTAL = 'org.freedesktop.portal.Desktop'
ROOT = '/org/freedesktop/portal/desktop'
CAST = 'org.freedesktop.portal.ScreenCast'
REQUEST = 'org.freedesktop.portal.Request'
SESSION = 'org.freedesktop.portal.Session'
WINDOW = 2


def window_target(version, streams):
    if version < 3 or len(streams) != 1:
        raise ValueError('A single window is required')
    node, props = streams[0]
    if props.get('source_type') != WINDOW or 'position' in props:
        raise ValueError('This is not an identified window')
    serial = int(props.get('pipewire-serial', 0))
    if 0 < serial < 2**64:
        return 'target-object', str(serial)
    # Older portals expose only a node on the portal-confined remote.
    if version < 6 and 0 < node < 2**32 - 1:
        return 'path', str(node)
    raise ValueError('Missing stable stream target')


def packet(seq, sample):
    cap = sample.get_caps().get_structure(0)
    width, height = cap.get_value('width'), cap.get_value('height')
    buf = sample.get_buffer()
    size = buf.get_size()
    if not (0 < width <= 960 and 0 < height <= 540 and 0 < size <= 3 << 20):
        raise ValueError('Frame exceeds source limit')
    jpeg = buf.extract_dup(0, size)
    if not jpeg.startswith(b'\xff\xd8') or not jpeg.endswith(b'\xff\xd9'):
        raise ValueError('Truncated JPEG')
    return jpeg, dict(type='stream_frame', seq=seq, ts_us=time.time_ns() // 1000,
                      width=width, height=height, keyframe=True, codec='jpeg',
                      data_b64=base64.b64encode(jpeg).decode('ascii'))


def wire(msg):
    return json.dumps(msg, separators=(',', ':')).encode('ascii') + b'\n'


def pipeline(Gst, count=0, target=None, fd=None):
    if count:
        source = f'videotestsrc pattern=ball num-buffers={count} is-live=true ! video/x-raw,width=480,height=270,framerate=10/1'
    else:
        if target is None or fd is None or fd < 0:
            raise ValueError('No portal grant')
        source = 'pipewiresrc name=src always-copy=true do-timestamp=true ! videorate drop-only=true max-rate=10'
    pipe = Gst.parse_launch(source +
        ' ! videoconvert ! videoscale ! video/x-raw,format=I420,width=(int)[2,960],height=(int)[2,540]' +
        ' ! jpegenc quality=75 ! appsink name=sink sync=false max-buffers=1 drop=true wait-on-eos=false')
    if not count:
        src = pipe.get_by_name('src')
        src.set_property('fd', fd)
        src.set_property(*target)
    if pipe.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
        pipe.set_state(Gst.State.NULL)
        raise RuntimeError('Video unavailable')
    return pipe


def synthetic(Gst, count):
    pipe = pipeline(Gst, count=count)
    try:
        sink = pipe.get_by_name('sink')
        for seq in range(1, count + 1):
            sample = sink.try_pull_sample(3 * Gst.SECOND)
            if not sample:
                raise RuntimeError('No synthetic frame')
            sys.stdout.buffer.write(wire(packet(seq, sample)[1]))
            sys.stdout.buffer.flush()
        sys.stdout.buffer.write(wire(dict(type='stream_stop')))
    finally:
        pipe.set_state(Gst.State.NULL)


class Share:
    def __init__(self, Gst, GLib, viewer, game):
        import dbus
        import dbus.mainloop.glib
        import gi
        gi.require_version('Gtk', '4.0')
        gi.require_version('Gdk', '4.0')
        from gi.repository import Gtk, Gdk
        dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
        self.Gst, self.GLib, self.dbus, self.Gdk = Gst, GLib, dbus, Gdk
        self.loop = GLib.MainLoop()
        self.bus = dbus.SessionBus()
        self.system = dbus.SystemBus()
        self.pipe = self.session = self.request = self.fd = None
        self.stopped = self.sharing = False
        self.seq = 0
        self.pending = b''
        self.partial = False
        self.recheck = 0
        self.expires = time.monotonic() + 300
        self.last_frame = time.monotonic()
        self.sender = self.bus.get_unique_name()[1:].replace('.', '_')
        self.login = self.system.get_object('org.freedesktop.login1',
                '/org/freedesktop/login1', introspect=False)
        self.login_path = self.login.GetSession(os.environ['XDG_SESSION_ID'],
                dbus_interface='org.freedesktop.login1.Manager', timeout=2)
        self.check_login()
        self.system.add_signal_receiver(self.stop, signal_name='Lock',
            dbus_interface='org.freedesktop.login1.Session', path=self.login_path,
            bus_name='org.freedesktop.login1')
        self.system.add_signal_receiver(self.changed, signal_name='PropertiesChanged',
            dbus_interface='org.freedesktop.DBus.Properties', path=self.login_path,
            bus_name='org.freedesktop.login1')
        self.bus.add_signal_receiver(self.portal_changed, signal_name='NameOwnerChanged',
            dbus_interface='org.freedesktop.DBus', bus_name='org.freedesktop.DBus', arg0=PORTAL)
        self.win = Gtk.Window(title='Side by Side · Share a game')
        self.win.set_default_size(420, 290)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        for edge in ('top', 'bottom', 'start', 'end'):
            getattr(box, 'set_margin_' + edge)(16)
        self.win.set_child(box)
        self.label = Gtk.Label(label=f'Let {viewer} watch {game} for up to 5 minutes?', wrap=True)
        box.append(self.label)
        self.viewer = viewer
        self.preview = Gtk.Picture()
        self.preview.set_size_request(280, 150)
        box.append(self.preview)
        self.button = Gtk.Button(label='Choose one game window')
        self.button.connect('clicked', self.next)
        box.append(self.button)
        end = Gtk.Button(label='Stop')
        end.add_css_class('destructive-action')
        end.connect('clicked', self.stop)
        self.win.connect('close-request', self.stop)
        box.append(end)
        self.win.present()
        GLib.timeout_add(25, self.tick)
        for sig in (signal.SIGTERM, signal.SIGINT):
            GLib.unix_signal_add(GLib.PRIORITY_HIGH, sig, self.stop)

    def check_login(self):
        p = self.system.get_object('org.freedesktop.login1', self.login_path, introspect=False)
        values = p.GetAll('org.freedesktop.login1.Session',
            dbus_interface='org.freedesktop.DBus.Properties', timeout=2)
        if (values['User'][0] != os.getuid() or not values['Active'] or values['LockedHint']
                or values['Remote'] or values['Type'] != 'wayland'):
            raise PermissionError('An active local Wayland login is required')

    def changed(self, interface, values, removed):
        if values.get('LockedHint') or not values.get('Active', True) or {'Active','LockedHint'} & set(removed):
            self.stop()

    def portal_changed(self, name, old, new):
        if old and old != new:
            self.stop()

    def next(self, *_):
        self.button.set_sensitive(False)
        try:
            self.check_login()
            if self.pipe:
                self.sharing = True
                self.button.set_visible(False)
                self.label.set_text('Sharing this window with ' + self.viewer)
                return
            p = self.bus.get_object(PORTAL, ROOT, introspect=False)
            self.cast = self.dbus.Interface(p, CAST)
            capabilities = p.GetAll(CAST, dbus_interface='org.freedesktop.DBus.Properties', timeout=3)
            self.version = capabilities['version']
            if self.version < 3 or not capabilities['AvailableSourceTypes'] & WINDOW:
                raise ValueError('Window sharing not supported')
            token = 'session' + secrets.token_hex(12)
            self.expected = ROOT + '/session/' + self.sender + '/' + token
            self.call('CreateSession', (), dict(session_handle_token=token), self.select)
        except Exception:
            self.stop(failed=True)

    def call(self, method, args, options, done):
        token = 'request' + secrets.token_hex(12)
        self.request = ROOT + '/request/' + self.sender + '/' + token
        def response(code, result):
            match.remove()
            self.request = None
            if self.stopped:
                return
            if code:
                self.stop(failed=code != 1)
                return
            try:
                done(result)
            except Exception:
                self.stop(failed=True)
        match = self.bus.add_signal_receiver(response, signal_name='Response',
            dbus_interface=REQUEST, bus_name=PORTAL, path=self.request)
        options['handle_token'] = token
        signature = {'CreateSession': 'a{sv}', 'SelectSources': 'oa{sv}', 'Start': 'osa{sv}'}[method]
        path = getattr(self.cast, method)(*args, self.dbus.Dictionary(options, signature='sv'),
                                          signature=signature, timeout=4)
        if path != self.request:
            raise ValueError('Unexpected request')

    def select(self, result):
        if result['session_handle'] != self.expected:
            raise ValueError('Unexpected portal session')
        self.session = self.dbus.ObjectPath(self.expected)
        self.bus.add_signal_receiver(self.stop, signal_name='Closed', dbus_interface=SESSION,
                                     bus_name=PORTAL, path=self.session)
        options = dict(types=self.dbus.UInt32(WINDOW), multiple=self.dbus.Boolean(False))
        if self.version >= 4:
            options['persist_mode'] = self.dbus.UInt32(0)
        self.call('SelectSources', (self.session,), options,
                  lambda _: self.call('Start', (self.session, ''), {}, self.start))

    def start(self, result):
        target = window_target(self.version, result['streams'])
        self.check_login()
        fd = self.cast.OpenPipeWireRemote(self.session, {}, signature='oa{sv}', timeout=3)
        self.fd = fd.take()
        self.pipe = pipeline(self.Gst, target=target, fd=self.fd)
        self.sink = self.pipe.get_by_name('sink')
        self.last_frame = time.monotonic()
        self.label.set_text('Check your preview before sharing with ' + self.viewer)
        self.button.set_label('Share this window')

    def tick(self):
        if self.stopped:
            return False
        try:
            if time.monotonic() >= self.expires or os.getppid() != self.parent:
                self.stop()
                return False
            if time.monotonic() >= self.recheck:
                self.check_login()
                if not self.bus.get_is_connected():
                    raise RuntimeError('Lost the session bus')
                self.recheck = time.monotonic() + 1
            if not self.pipe:
                return True
            if self.pipe.get_bus().pop_filtered(self.Gst.MessageType.ERROR | self.Gst.MessageType.EOS):
                raise RuntimeError('Stream closed')
            if time.monotonic() - self.last_frame > 10:
                raise RuntimeError('Source stalled')
            if self.pending:
                try:
                    n = os.write(1, self.pending)
                    self.pending = self.pending[n:]
                    self.partial = bool(self.pending)
                except BlockingIOError:
                    pass
                if self.pending:
                    return True
            sample = self.sink.try_pull_sample(0)
            if sample:
                self.last_frame = time.monotonic()
                self.seq += 1
                jpeg, message = packet(self.seq, sample)
                self.preview.set_paintable(self.Gdk.Texture.new_from_bytes(self.GLib.Bytes.new(jpeg)))
                if self.sharing:
                    self.pending = wire(message)
                else:
                    self.button.set_sensitive(True)
            return True
        except Exception:
            self.stop(failed=True)
            return False

    def stop(self, *_, failed=False):
        if self.stopped:
            return False
        self.stopped = True
        self.preview.set_paintable(None)
        self.win.set_visible(False)
        # Never concatenate a stop message onto a partially written frame.
        # Incomplete lines must be discarded and EOF always revokes the grant.
        if not self.partial:
            try:
                os.write(1, wire(dict(type='stream_unavailable' if failed else 'stream_stop')))
            except OSError:
                pass
        os.close(1)
        self.pending = b''
        if self.pipe:
            self.pipe.set_state(self.Gst.State.NULL)
        for interface, path in ((REQUEST,self.request),(SESSION,self.session)):
            if path:
                try:
                    self.bus.get_object(PORTAL,path,introspect=False).Close(dbus_interface=interface,timeout=1)
                except Exception:
                    pass
        self.loop.quit()
        return False


def main():
    ap = argparse.ArgumentParser()
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument('--synthetic', action='store_true')
    mode.add_argument('--window', action='store_true')
    ap.add_argument('--frames', type=int, choices=range(1,61), default=6, metavar='N')
    ap.add_argument('--viewer')
    ap.add_argument('--game')
    args = ap.parse_args()
    import gi
    gi.require_version('Gst','1.0')
    gi.require_version('GstApp','1.0')
    from gi.repository import Gst, GstApp, GLib
    Gst.init(None)
    if args.synthetic:
        synthetic(Gst, args.frames)
        return
    if (os.geteuid() == 0 or os.getenv('SSH_CONNECTION') or os.getenv('SSH_TTY') or not os.getenv('WAYLAND_DISPLAY')
            or not stat.S_ISFIFO(os.fstat(1).st_mode) or not os.getenv('XDG_SESSION_ID')):
        ap.error('A local Wayland launcher and dedicated output pipe are required.')
    for label in (args.viewer, args.game):
        if not label or len(label)>30 or not all(c.isalnum() or c in " -'" for c in label):
            ap.error('Specify the approved viewer and game.')
    os.set_blocking(1,False)
    share = Share(Gst, GLib, args.viewer, args.game)
    share.parent = os.getppid()
    try:
        share.loop.run()
    finally:
        share.stop()


if __name__ == '__main__':
    main()
