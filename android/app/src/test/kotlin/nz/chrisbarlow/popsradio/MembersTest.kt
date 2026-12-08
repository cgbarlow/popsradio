package nz.chrisbarlow.popsradio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Reading the Members off the service's `joined` and `member` messages (#384, docs/protocol.md "joined"). */
class MembersTest {
    private fun joined(s: String) = Members.joined(JSONObject(s))

    @Test fun theMembersAreRead() = assertEquals(
        mapOf(1 to "Alice", 3 to "Bob"),
        joined("""{"t":"joined","v":1,"you":3,"members":[{"id":1,"name":"Alice"},{"id":3,"name":"Bob"}],"talking":null}"""),
    )

    @Test fun malformedEntriesAreSkippedNotThrown() = assertEquals(
        mapOf(3 to "Bob"),
        joined("""{"t":"joined","v":1,"you":3,"members":[
            "Alice", 7, null, [1],
            {"name":"No id"}, {"id":2}, {"id":"4","name":"Id a string"}, {"id":5,"name":6}, {"id":1.5,"name":"Half"},
            {"id":3,"name":"Bob"}]}"""),
    )

    @Test fun noMembersOrMembersNotAListIsNobody() {
        assertEquals(emptyMap<Int, String>(), joined("""{"t":"joined","v":1,"you":3}"""))
        assertEquals(emptyMap<Int, String>(), joined("""{"t":"joined","v":1,"you":3,"members":{"id":1,"name":"Alice"}}"""))
    }

    private fun member(s: String) = Members.member(JSONObject(s))

    @Test fun aMemberComingOrGoingIsRead() {
        assertEquals(Members.Change(3, "Bob", true), member("""{"t":"member","id":3,"name":"Bob","present":true}"""))
        assertEquals(Members.Change(3, "Bob", false), member("""{"t":"member","id":3,"name":"Bob","present":false}"""))
    }

    @Test fun aMalformedMemberIsIgnored() {
        assertNull(member("""{"t":"member","name":"Bob","present":true}"""))
        assertNull(member("""{"t":"member","id":"3","name":"Bob","present":true}"""))
        assertNull(member("""{"t":"member","id":3,"present":true}"""))
        assertNull(member("""{"t":"member","id":3,"name":"Bob"}"""))
        assertNull(member("""{"t":"member","id":3,"name":"Bob","present":"yes"}"""))
    }

    private fun who(s: String) = Members.who(JSONObject(s))

    @Test fun whoIsTheSenderId() {
        assertEquals(1, who("""{"t":"talking","who":1}"""))
        assertEquals(2, who("""{"t":"end","who":2,"reason":"end"}"""))
    }

    @Test fun noIntegerWhoIsNobody() {
        assertNull(who("""{"t":"talking"}"""))
        assertNull(who("""{"t":"denied","who":"1"}"""))
        assertNull(who("""{"t":"end","who":null,"reason":"end"}"""))
        assertNull(who("""{"t":"talking","who":1.5}"""))
    }

    @Test fun joinedTalkingIsAnIdOrNobody() {
        assertEquals(1, Members.talking(JSONObject("""{"t":"joined","talking":1}""")))
        assertNull(Members.talking(JSONObject("""{"t":"joined","talking":null}""")))
        assertNull(Members.talking(JSONObject("""{"t":"joined","talking":"Alice"}""")))
    }

    // Open mode (RFC 0012, docs/protocol.md "open", #654).

    @Test fun joinedSaysWhoIsOpen() = assertEquals(
        setOf(1),
        Members.joinedOpen(JSONObject("""{"t":"joined","v":1,"you":3,"members":[{"id":1,"name":"Pop","open":true},{"id":3,"name":"Bob"},{"id":4,"name":"Ann","open":false}]}""")),
    )

    @Test fun joinedOpenSkipsWhatIsNotTrueOrNotAMember() {
        assertEquals(emptySet<Int>(), Members.joinedOpen(JSONObject("""{"t":"joined","you":3,"members":[
            {"id":1,"name":"Pop","open":"true"}, {"id":2,"name":"Ann","open":1}, {"name":"No id","open":true}, {"id":5,"open":true}]}""")))
        assertEquals(emptySet<Int>(), Members.joinedOpen(JSONObject("""{"t":"joined","you":3}""")))
    }

    private fun open(s: String) = Members.open(JSONObject(s))

    @Test fun anOpenIsRead() {
        assertEquals(Members.Open(3, true), open("""{"t":"open","who":3,"on":true}"""))
        assertEquals(Members.Open(3, false), open("""{"t":"open","who":3,"on":false}"""))
    }

    @Test fun aMalformedOpenIsIgnored() {
        assertNull(open("""{"t":"open","on":true}"""))
        assertNull(open("""{"t":"open","who":"3","on":true}"""))
        assertNull(open("""{"t":"open","who":3}"""))
        assertNull(open("""{"t":"open","who":3,"on":"yes"}"""))
    }

    private fun end(s: String) = Members.end(JSONObject(s))

    @Test fun anEndYieldIsReadAsAnyReason() {
        assertEquals(Members.End(1, "yield"), end("""{"t":"end","who":1,"reason":"yield"}"""))
        assertEquals(Members.End(1, "end"), end("""{"t":"end","who":1,"reason":"end"}"""))
        assertEquals(Members.End(1, "some-later-reason"), end("""{"t":"end","who":1,"reason":"some-later-reason"}"""))
        assertEquals(Members.End(1, ""), end("""{"t":"end","who":1}"""))
        assertNull(end("""{"t":"end","reason":"yield"}"""))
    }
}
