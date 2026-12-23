package org.classbeat.player.fake

import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import javax.net.ServerSocketFactory
import javax.net.SocketFactory

/** How a host's name becomes its addresses, as RiderSocket takes it. */
typealias Lookup = (String) -> Array<InetAddress>

/**
 * Other loopback addresses on the port of [server], for a host with more than one address. Nothing
 * leaves the machine, and nothing here ever speaks.
 */
class LoopbackAddresses(private val server: LoopbackHttps) : AutoCloseable {
    private val port = server.origin.substringAfterLast(':').toInt()
    private val open = mutableListOf<AutoCloseable>()

    val here: InetAddress = InetAddress.getByName("127.0.0.1")

    /** Nothing listens here. */
    val refuses: InetAddress = InetAddress.getByName("127.0.0.2")

    /** The connection is made, and then nothing is said. */
    val silent: InetAddress = InetAddress.getByName("127.0.0.3").also { listen(it, 16) }

    /** Not even the connection is made: the one place in its queue is taken. */
    val unreachable: InetAddress = InetAddress.getByName("127.0.0.4").also { address ->
        listen(address, 1)
        while (true) {
            val client = SocketFactory.getDefault().createSocket()
            open += client
            try {
                client.connect(InetSocketAddress(address, port), 500)
            } catch (e: SocketTimeoutException) {
                break
            }
        }
    }

    private fun listen(address: InetAddress, queue: Int) {
        open += ServerSocketFactory.getDefault().createServerSocket(port, queue, address)
    }

    override fun close() = open.forEach { it.close() }
}
