// A private TURN service. Relay sockets can send only to other allocations
// owned by this process. Never forward to arbitrary LAN or internet ports.
package main

import (
	"bufio"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pion/turn/v4"
)

type generator struct {
	*turn.RelayAddressGeneratorPortRange
	active sync.Map
}
type relay struct {
	net.PacketConn
	g *generator
}

func (g *generator) AllocatePacketConn(network string, requested int) (net.PacketConn, net.Addr, error) {
	c, a, err := g.RelayAddressGeneratorPortRange.AllocatePacketConn(network, requested)
	if err != nil {
		return nil, nil, err
	}
	r := &relay{c, g}
	g.active.Store(c.LocalAddr().String(), r)
	return r, a, nil
}
func (r *relay) Close() error {
	r.g.active.CompareAndDelete(r.LocalAddr().String(), r)
	return r.PacketConn.Close()
}
func (r *relay) WriteTo(p []byte, a net.Addr) (int, error) {
	if _, ok := r.g.active.Load(a.String()); !ok {
		return len(p), nil
	}
	return r.PacketConn.WriteTo(p, a)
}
func main() {
	_, block, _ := net.ParseCIDR("100.64.0.0/10")
	ip := net.ParseIP(os.Args[1])
	if !block.Contains(ip) {
		log.Fatal("expected tailnet address")
	}
	input := bufio.NewReader(os.Stdin)
	key, err := input.ReadString('\n')
	if err != nil || len(key) < 48 {
		log.Fatal("missing secret")
	}
	secret := []byte(strings.TrimSpace(key))
	g := &generator{RelayAddressGeneratorPortRange: &turn.RelayAddressGeneratorPortRange{RelayAddress: ip, Address: ip.String(), MinPort: 49180, MaxPort: 49279}}
	local, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: 3478})
	if err != nil {
		log.Fatal(err)
	}
	srv, err := turn.NewServer(turn.ServerConfig{
		Realm: "side-by-side",
		AuthHandler: func(name, realm string, addr net.Addr) ([]byte, bool) {
			host, _, _ := net.SplitHostPort(addr.String())

			expiry, err := strconv.ParseInt(strings.SplitN(name, ":", 2)[0], 10, 64)
			if realm != "side-by-side" || err != nil || expiry <= time.Now().Unix() || (!block.Contains(net.ParseIP(host)) && host != "127.0.0.1") {
				return nil, false
			}
			mac := hmac.New(sha256.New, secret)
			mac.Write([]byte(name))
			return turn.GenerateAuthKey(name, realm, base64.StdEncoding.EncodeToString(mac.Sum(nil))), true
		},
		ListenerConfigs: []turn.ListenerConfig{{Listener: local, RelayAddressGenerator: g, PermissionHandler: func(_ net.Addr, peer net.IP) bool { return ip.Equal(peer) }}},
	})
	if err != nil {
		log.Fatal(err)
	}
	defer srv.Close()
	fmt.Println("ready")
	io.Copy(io.Discard, input)
}
